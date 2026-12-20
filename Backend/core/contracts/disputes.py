"""Dispute transitions serialize with deliveries and cancellation on the job row."""
from django.contrib.auth.models import Permission
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied

from jobs.services import MarketplaceConflict, lock_job
from jobs.models import Contract
from notifications.events import Event, other_participant, record_contract
from .cancellations import cancel_locked, locked_contract, obsolete_pending, require_active, require_in_progress
from .deliveries import require_current, review_locked
from .models import ContractActivity, Dispute, DisputeAttachment
from .storage import discard_uploads, save_uploads


Kind = ContractActivity.Kind
Status = Dispute.Status
Resolution = Dispute.Resolution


def is_moderator(user):
    # Require a current explicit grant, including for staff and superusers.
    return user.is_authenticated and user.is_active and Permission.objects.filter(
        Q(user=user) | Q(group__user=user), content_type__app_label="contracts",
        content_type__model="dispute", codename="moderate_dispute",
    ).exists()


def participant(user, contract):
    return user.pk in (contract.client_id, contract.freelancer_id)


def require_moderator(user, contract):
    if participant(user, contract) or not is_moderator(user):
        raise PermissionDenied("An independent dispute moderator is required.")


@transaction.atomic
def open_dispute(actor, parent, *, reason, description, milestone_id=None, cancellation_request_id=None):
    job, contract = locked_contract(actor, parent)
    require_active(job, contract)
    milestone = get_object_or_404(contract.execution_milestones, public_id=milestone_id) if milestone_id else None
    target = (get_object_or_404(contract.cancellation_requests, public_id=cancellation_request_id)
              if cancellation_request_id else None)
    pending = contract.cancellation_requests.filter(status="PENDING").first()
    dispute = contract.disputes.create(
        opened_by=actor, reason=reason, description=description, milestone=milestone,
        submission=milestone.submissions.first() if milestone else None,
        cancellation_request=target, superseded_request=pending,
    )
    contract.activities.create(actor=actor, kind=Kind.DISPUTE_OPENED, dispute=dispute)
    if pending:
        obsolete_pending(contract, actor)
    record_contract(Event.DISPUTE_OPENED, f"dispute:{dispute.public_id}:opened", contract,
                    (other_participant(contract, actor),), dispute=dispute)
    return dispute


def locked_dispute(parent):
    job = lock_job(parent.contract.job_id)
    dispute = get_object_or_404(Dispute.objects.select_related("contract", "milestone", "submission"),
                                pk=parent.pk, contract_id=parent.contract_id, contract__job=job)
    require_in_progress(job, dispute.contract)
    if dispute.status == Status.RESOLVED:
        raise MarketplaceConflict("This dispute has already been resolved.")
    return job, dispute


def add_statement(actor, parent, *, text, files):
    if not participant(actor, parent.contract):
        raise PermissionDenied("Only participants may provide evidence.")
    stored = []
    try:
        save_uploads(files, stored)
        with transaction.atomic(durable=True):
            _, dispute = locked_dispute(parent)
            if not participant(actor, dispute.contract):
                raise PermissionDenied("Only participants may provide evidence.")
            statement = dispute.statements.create(author=actor, text=text, attachment_count=len(stored))
            DisputeAttachment.objects.bulk_create([
                DisputeAttachment(statement=statement, position=index, **item)
                for index, item in enumerate(stored, 1)
            ])
            dispute.contract.activities.create(actor=actor, kind=Kind.DISPUTE_STATEMENT,
                                               dispute=dispute, statement=statement)
            record_contract(Event.DISPUTE_EVIDENCE_ADDED, f"statement:{statement.public_id}:added", dispute.contract,
                            (other_participant(dispute.contract, actor),), dispute=dispute)
        return statement
    except Exception:
        discard_uploads(stored)
        raise


@transaction.atomic
def start_review(actor, parent):
    _, dispute = locked_dispute(parent)
    require_moderator(actor, dispute.contract)
    if dispute.status != Status.OPEN:
        raise MarketplaceConflict("The dispute is already under review.")
    dispute.status = Status.UNDER_REVIEW
    dispute.reviewed_by = actor
    dispute.review_started_at = timezone.now()
    dispute.save(update_fields=["status", "reviewed_by", "review_started_at"])
    dispute.contract.activities.create(actor=actor, kind=Kind.DISPUTE_REVIEW, dispute=dispute)
    record_contract(Event.DISPUTE_UNDER_REVIEW, f"dispute:{dispute.public_id}:under-review", dispute.contract,
                    dispute=dispute)
    return dispute


@transaction.atomic
def resolve_dispute(actor, parent, *, resolution, explanation, submission_id=None, version=None,
                    latest_statement_id=None):
    job, dispute = locked_dispute(parent)
    contract = dispute.contract
    require_moderator(actor, contract)
    if dispute.status != Status.UNDER_REVIEW:
        raise MarketplaceConflict("Start reviewing this dispute before resolving it.")
    latest = dispute.statements.values_list("public_id", flat=True).first()
    if latest != latest_statement_id:
        raise MarketplaceConflict("Review the latest evidence before resolving this dispute.")
    if resolution in (Resolution.APPROVE_SUBMISSION, Resolution.REQUIRE_REVISION):
        submission = dispute.submission
        if (not submission or submission.public_id != submission_id or submission.version != version
                or submission.milestone_id != dispute.milestone_id or dispute.milestone.contract_id != contract.pk):
            raise MarketplaceConflict("The decision must reference the exact disputed submission and version.")
        require_current(dispute.milestone, submission, version)

    # Store the authority first. The review/cancellation and its activity must commit with it.
    dispute.status = Status.RESOLVED
    dispute.resolution = resolution
    dispute.explanation = explanation
    dispute.resolved_by = actor
    dispute.resolved_at = timezone.now()
    dispute.save(update_fields=["status", "resolution", "explanation", "resolved_by", "resolved_at"])
    contract.activities.create(actor=actor, kind=Kind.DISPUTE_RESOLVED, dispute=dispute)
    if resolution == Resolution.CANCEL:
        cancel_locked(job, contract, dispute=dispute)
        contract.activities.create(actor=actor, kind=Kind.CANCELLED, dispute=dispute)
    elif resolution in (Resolution.APPROVE_SUBMISSION, Resolution.REQUIRE_REVISION):
        decision = "APPROVE" if resolution == Resolution.APPROVE_SUBMISSION else "REQUEST_REVISION"
        review_locked(actor, job, contract, dispute.milestone, submission, version, decision, explanation,
                      dispute=dispute)
    record_contract(Event.DISPUTE_RESOLVED, f"dispute:{dispute.public_id}:resolved", contract,
                    dispute=dispute, dispute_closed_contract=contract.status != Contract.Status.ACTIVE)
    return dispute
