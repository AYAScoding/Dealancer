"""Cancellation and delivery writes serialize on the same job row."""
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from jobs.models import Contract, Job
from jobs.services import MarketplaceConflict, lock_job
from .models import CancellationRequest, ContractActivity, ContractMilestone


Status = CancellationRequest.Status
Kind = ContractActivity.Kind


def locked_contract(actor, parent):
    job = lock_job(parent.job_id)
    contract = get_object_or_404(Contract, pk=parent.pk, job=job)
    if actor.pk not in (contract.client_id, contract.freelancer_id):
        raise PermissionDenied("Only contract participants may perform this action.")
    return job, contract


def require_active(job, contract):
    if contract.disputes.exclude(status="RESOLVED").exists():
        raise MarketplaceConflict("This contract is frozen until its dispute is resolved.")
    require_in_progress(job, contract)


def require_in_progress(job, contract):
    if contract.status != Contract.Status.ACTIVE or job.status != Job.Status.IN_PROGRESS:
        raise MarketplaceConflict("This contract is no longer active.")


@transaction.atomic
def request_cancellation(actor, parent, *, reason):
    job, contract = locked_contract(actor, parent)
    require_active(job, contract)
    if contract.cancellation_requests.filter(status=Status.PENDING).exists():
        raise MarketplaceConflict("This contract already has a pending cancellation request.")
    item = contract.cancellation_requests.create(requester=actor, reason=reason)
    contract.activities.create(actor=actor, kind=Kind.CANCELLATION_REQUESTED, cancellation_request=item)
    return item


def resolve(item, status, responder=None, comment=""):
    item.status = status
    item.responder = responder
    item.response_comment = comment
    item.resolved_at = timezone.now()
    item.save(update_fields=["status", "responder", "response_comment", "resolved_at"])


@transaction.atomic
def respond(actor, parent, request_id, *, decision, comment=""):
    job, contract = locked_contract(actor, parent)
    item = get_object_or_404(contract.cancellation_requests, public_id=request_id)
    require_active(job, contract)
    if item.status != Status.PENDING:
        raise MarketplaceConflict("This cancellation request is no longer pending.")
    if decision == "WITHDRAW":
        if item.requester_id != actor.pk:
            raise PermissionDenied("Only the requester may withdraw this request.")
        resolve(item, Status.WITHDRAWN)
        kind = Kind.CANCELLATION_WITHDRAWN
    else:
        if item.requester_id == actor.pk:
            raise PermissionDenied("Only the other participant may respond.")
        if decision == "DECLINE":
            resolve(item, Status.DECLINED, actor, comment)
            kind = Kind.CANCELLATION_DECLINED
        elif decision == "APPROVE":
            resolve(item, Status.APPROVED, actor, comment)
            cancel_locked(job, contract)
            kind = Kind.CANCELLED
        else:
            raise ValueError("Unknown cancellation decision.")
    contract.activities.create(actor=actor, kind=kind, cancellation_request=item)
    return item


def cancel_locked(job, contract):
    """Caller holds the job lock and has recorded mutual consent or a moderator decision."""
    contract.status = Contract.Status.CANCELLED
    contract.save(update_fields=["status", "updated_at"])
    job.status = Job.Status.CANCELLED
    job.save(update_fields=["status", "updated_at"])
    contract.execution_milestones.filter(status__in=[
        ContractMilestone.Status.OPEN, ContractMilestone.Status.SUBMITTED,
        ContractMilestone.Status.REVISION_REQUESTED,
    ]).update(status=ContractMilestone.Status.CANCELLED_WITH_CONTRACT)


def obsolete_pending(contract, actor):
    """Retire the pending request on final approval or dispute opening under the job lock."""
    item = contract.cancellation_requests.filter(status=Status.PENDING).first()
    if item:
        resolve(item, Status.OBSOLETE)
        contract.activities.create(actor=actor, kind=Kind.CANCELLATION_OBSOLETE, cancellation_request=item)
