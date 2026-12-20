"""Execution writes share the job lock with cancellation and hiring."""
from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import PermissionDenied

from jobs.models import Contract, Job
from jobs.services import MarketplaceConflict, lock_job
from notifications.events import Event, record_contract
from .cancellations import obsolete_pending, require_active
from .models import ContractActivity, ContractMilestone, SubmissionAttachment, SubmissionReview
from .storage import discard_uploads, save_uploads


def locked_execution(actor, parent, milestone_id, role):
    job = lock_job(parent.job_id)
    contract = get_object_or_404(Contract, pk=parent.pk, job=job)
    participant = contract.freelancer_id if role == "FREELANCER" else contract.client_id
    if actor.role != role or actor.pk != participant:
        raise PermissionDenied("This action belongs to the other contract participant.")
    milestone = get_object_or_404(contract.execution_milestones, public_id=milestone_id)
    require_active(job, contract)
    return job, contract, milestone


def submit(actor, parent, milestone_id, *, description, links, files, previous_submission_id=None):
    if actor.role != "FREELANCER" or parent.freelancer_id != actor.pk:
        raise PermissionDenied("Only the assigned freelancer can submit work.")
    stored = []
    try:
        # Keep file I/O outside the job lock. Recheck all mutable state after staging.
        save_uploads(files, stored)
        with transaction.atomic(durable=True):
            _, contract, milestone = locked_execution(actor, parent, milestone_id, "FREELANCER")
            latest = milestone.submissions.select_related("review").first()
            if latest is None:
                eligible = milestone.status == "OPEN" and previous_submission_id is None
            else:
                eligible = (milestone.status == "REVISION_REQUESTED" and previous_submission_id == latest.public_id
                            and hasattr(latest, "review") and latest.review.decision == "REQUEST_REVISION")
            if not eligible:
                raise MarketplaceConflict("Refresh the milestone and review its latest submission.")
            submission = milestone.submissions.create(
                author=actor, version=latest.version + 1 if latest else 1, description=description,
                links=links, attachment_count=len(stored),
            )
            SubmissionAttachment.objects.bulk_create([
                SubmissionAttachment(submission=submission, position=index, **item)
                for index, item in enumerate(stored, 1)
            ])
            milestone.status = ContractMilestone.Status.SUBMITTED
            milestone.save(update_fields=["status"])
            contract.activities.create(actor=actor, submission=submission,
                                       kind="RESUBMITTED" if latest else "SUBMITTED")
            event = Event.MILESTONE_RESUBMITTED if latest else Event.MILESTONE_SUBMITTED
            record_contract(event, f"submission:{submission.public_id}:submitted", contract, (contract.client,),
                            milestone=milestone)
        return submission
    except Exception:
        discard_uploads(stored)
        raise


@transaction.atomic
def review(actor, parent, milestone_id, submission_id, *, version, decision, comment):
    job, contract, milestone = locked_execution(actor, parent, milestone_id, "CLIENT")
    submission = get_object_or_404(milestone.submissions, public_id=submission_id)
    return review_locked(actor, job, contract, milestone, submission, version, decision, comment)


def review_locked(actor, job, contract, milestone, submission, version, decision, comment, *, dispute=None):
    """Participant review or a recorded moderator ruling, inside the caller's job-locked transaction."""
    require_current(milestone, submission, version)
    result = SubmissionReview.objects.create(submission=submission, reviewer=actor, decision=decision, comment=comment)
    approved = decision == SubmissionReview.Decision.APPROVE
    milestone.status = ContractMilestone.Status.APPROVED if approved else ContractMilestone.Status.REVISION_REQUESTED
    milestone.save(update_fields=["status"])
    contract.activities.create(actor=actor, submission=submission, kind=milestone.status, dispute=dispute)
    event = Event.MILESTONE_APPROVED if approved else Event.MILESTONE_REVISION_REQUESTED
    record_contract(event, f"submission:{submission.public_id}:reviewed", contract, (contract.freelancer,),
                    milestone=milestone, dispute=dispute)
    if approved and not contract.execution_milestones.exclude(status="APPROVED").exists():
        if contract.execution_milestones.count() != contract.hired_version.milestones.count():
            raise MarketplaceConflict("The execution plan is incomplete.")
        contract.status = Contract.Status.COMPLETED
        contract.save(update_fields=["status", "updated_at"])
        job.status = Job.Status.COMPLETED
        job.save(update_fields=["status", "updated_at"])
        obsolete_pending(contract, actor)
        contract.activities.create(actor=actor, kind=ContractActivity.Kind.COMPLETED, dispute=dispute)
        record_contract(Event.CONTRACT_COMPLETED, f"contract:{contract.public_id}:closed", contract,
                        dispute=dispute, dispute_closed_contract=dispute is not None)
    return result


def require_current(milestone, submission, version):
    if (milestone.status != "SUBMITTED" or submission.version != version
            or milestone.submissions.filter(version__gt=version).exists() or hasattr(submission, "review")):
        raise MarketplaceConflict("Only the latest unreviewed submission can be reviewed.")
