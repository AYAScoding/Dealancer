from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import APIException, PermissionDenied, ValidationError

from .models import Bid, Contract, Job
from .tasks import send_hiring_emails


class MarketplaceConflict(APIException):
    status_code = 409
    default_detail = "The marketplace record has changed."


def lock_job(job_id):
    """Call inside atomic(), before reading or writing dependent marketplace state."""
    return get_object_or_404(Job.objects.select_for_update(), pk=job_id)


@transaction.atomic
def accept_bid(actor, job_id, bid_id, version_id=None):
    job = lock_job(job_id)
    if actor.role != "CLIENT" or actor.pk != job.client_id:
        raise PermissionDenied("Only the job owner can hire.")
    bid = get_object_or_404(Bid, job=job, pk=bid_id)
    if job.status != Job.Status.OPEN or bid.status != Bid.Status.PENDING:
        raise MarketplaceConflict("Hiring requires an open job and a pending bid.")
    if job.bids.filter(status=Bid.Status.ACCEPTED).exists() or Contract.objects.filter(job=job).exists():
        raise MarketplaceConflict("This job already has a hire.")

    version = bid.current_version
    if version is None or version.bid_id != bid.pk:
        raise MarketplaceConflict("This bid has no valid current proposal.")
    if (version_id is None and version.number != 1) or (version_id is not None and str(version_id) != str(version.pk)):
        raise MarketplaceConflict("Review the current proposal and hire its explicit proposal_version_id.")

    job.status = Job.Status.IN_PROGRESS
    job.save(update_fields=["status", "updated_at"])
    bid.status = Bid.Status.ACCEPTED
    bid.save(update_fields=["status", "updated_at"])
    job.bids.filter(status=Bid.Status.PENDING).update(status=Bid.Status.REJECTED)
    Contract.objects.create(job=job, client_id=job.client_id, freelancer_id=bid.freelancer_id,
                            accepted_bid=bid, hired_version=version, amount=version.proposed_amount)
    transaction.on_commit(lambda: send_hiring_emails.delay(job.pk, bid.pk), robust=True)
    bid.job = job
    return bid


@transaction.atomic
def transition_job(actor, job_id, target, *, contract_id=None):
    job = lock_job(job_id)
    contract = Contract.objects.filter(job=job).first()
    if contract_id is None:
        if actor.role != "CLIENT" or actor.pk != job.client_id:
            raise PermissionDenied("Only the job owner can update this job.")
    elif contract is None or contract.pk != contract_id:
        raise MarketplaceConflict("Contract no longer belongs to this job.")
    elif actor.pk not in (contract.client_id, contract.freelancer_id):
        raise PermissionDenied("Only contract participants can update this contract.")

    if target not in (Job.Status.COMPLETED, Job.Status.CANCELLED):
        raise ValidationError({"status": "Unknown terminal status."})
    if contract is None:
        if job.status != Job.Status.OPEN or target != Job.Status.CANCELLED:
            raise MarketplaceConflict("Only an open job can be cancelled without a contract.")
    else:
        if job.status != Job.Status.IN_PROGRESS or contract.status != Contract.Status.ACTIVE:
            raise MarketplaceConflict("This transition requires an active contract and an in-progress job.")
        contract.status = target
        contract.save(update_fields=["status", "updated_at"])
        contract.job = job

    job.status = target
    job.save(update_fields=["status", "updated_at"])
    return job, contract
