from django.conf import settings
from django.db import models

from jobs.models import PublicResource


class ContractMilestone(PublicResource):
    class Status(models.TextChoices):
        OPEN = "OPEN", "Open"
        SUBMITTED = "SUBMITTED", "Submitted"
        REVISION_REQUESTED = "REVISION_REQUESTED", "Revision requested"
        APPROVED = "APPROVED", "Approved"
        CLOSED_WITH_CONTRACT = "CLOSED_WITH_CONTRACT", "Closed with contract"
        CANCELLED_WITH_CONTRACT = "CANCELLED_WITH_CONTRACT", "Cancelled with contract"

    contract = models.ForeignKey("jobs.Contract", on_delete=models.PROTECT, related_name="execution_milestones")
    source = models.OneToOneField("jobs.ProposedMilestone", on_delete=models.PROTECT, related_name="execution")
    title = models.TextField()
    scope = models.TextField()
    amount = models.DecimalField(max_digits=10, decimal_places=2, null=True)
    position = models.PositiveIntegerField()
    deadline = models.DateTimeField(null=True)
    status = models.CharField(max_length=24, choices=Status.choices, default=Status.OPEN)

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["contract", "position"], name="execution_position_per_contract"),
            models.CheckConstraint(condition=models.Q(position__gte=1, amount__gte=0), name="execution_valid_terms"),
            models.CheckConstraint(condition=models.Q(status__in=[
                "OPEN", "SUBMITTED", "REVISION_REQUESTED", "APPROVED", "CLOSED_WITH_CONTRACT", "CANCELLED_WITH_CONTRACT",
            ]), name="execution_valid_status"),
        ]


class Submission(PublicResource):
    milestone = models.ForeignKey(ContractMilestone, on_delete=models.PROTECT, related_name="submissions")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    version = models.PositiveIntegerField()
    description = models.TextField()
    links = models.JSONField(default=list)
    attachment_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-version"]
        constraints = [
            models.UniqueConstraint(fields=["milestone", "version"], name="submission_version_per_milestone"),
            models.CheckConstraint(condition=models.Q(version__gte=1) & ~models.Q(description=""),
                                   name="valid_submission_version_and_description"),
        ]


class SubmissionAttachment(PublicResource):
    submission = models.ForeignKey(Submission, on_delete=models.PROTECT, related_name="attachments")
    position = models.PositiveIntegerField()
    storage_key = models.CharField(max_length=128, unique=True, editable=False)
    filename = models.CharField(max_length=255)
    size = models.PositiveBigIntegerField()
    content_type = models.CharField(max_length=100)

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["submission", "position"], name="attachment_position_per_submission"),
            models.CheckConstraint(condition=models.Q(position__gte=1, size__gte=1), name="valid_attachment_metadata"),
        ]


class SubmissionReview(PublicResource):
    class Decision(models.TextChoices):
        APPROVE = "APPROVE", "Approve"
        REQUEST_REVISION = "REQUEST_REVISION", "Request revision"

    submission = models.OneToOneField(Submission, on_delete=models.PROTECT, related_name="review")
    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    decision = models.CharField(max_length=20, choices=Decision.choices)
    comment = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(decision="APPROVE") | (
                models.Q(decision="REQUEST_REVISION") & models.Q(comment__regex=r"\S")),
                name="valid_submission_review"),
        ]


class CancellationRequest(PublicResource):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        APPROVED = "APPROVED", "Approved"
        DECLINED = "DECLINED", "Declined"
        WITHDRAWN = "WITHDRAWN", "Withdrawn"
        OBSOLETE = "OBSOLETE", "Obsolete"

    contract = models.ForeignKey("jobs.Contract", on_delete=models.PROTECT, related_name="cancellation_requests")
    requester = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    reason = models.TextField()
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING)
    responder = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+", null=True)
    response_comment = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-pk"]
        constraints = [
            models.UniqueConstraint(fields=["contract"], condition=models.Q(status="PENDING"),
                                    name="one_pending_cancellation"),
            models.CheckConstraint(condition=models.Q(reason__regex=r"\S"), name="cancellation_requires_reason"),
            models.CheckConstraint(condition=(
                models.Q(status="PENDING", responder__isnull=True, resolved_at__isnull=True, response_comment="")
                | (models.Q(resolved_at__gte=models.F("created_at"), resolved_at__isnull=False) & (
                    models.Q(status__in=["WITHDRAWN", "OBSOLETE"], responder__isnull=True, response_comment="")
                    | (models.Q(status__in=["APPROVED", "DECLINED"], responder__isnull=False)
                       & ~models.Q(responder=models.F("requester")))
                ))
            ), name="valid_cancellation_resolution"),
        ]


class ContractActivity(PublicResource):
    class Kind(models.TextChoices):
        SUBMITTED = "SUBMITTED", "Submitted"
        RESUBMITTED = "RESUBMITTED", "Resubmitted"
        REVISION_REQUESTED = "REVISION_REQUESTED", "Revision requested"
        APPROVED = "APPROVED", "Approved"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"
        CANCELLATION_REQUESTED = "CANCELLATION_REQUESTED", "Cancellation requested"
        CANCELLATION_DECLINED = "CANCELLATION_DECLINED", "Cancellation declined"
        CANCELLATION_WITHDRAWN = "CANCELLATION_WITHDRAWN", "Cancellation withdrawn"
        CANCELLATION_OBSOLETE = "CANCELLATION_OBSOLETE", "Cancellation obsolete"

    contract = models.ForeignKey("jobs.Contract", on_delete=models.PROTECT, related_name="activities")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    submission = models.ForeignKey(Submission, on_delete=models.PROTECT, null=True, related_name="activities")
    cancellation_request = models.ForeignKey(CancellationRequest, on_delete=models.PROTECT, null=True,
                                             related_name="activities")
    kind = models.CharField(max_length=24, choices=Kind.choices)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-pk"]
        indexes = [models.Index(fields=["contract", "-id"], name="contract_activity_order")]
        constraints = [
            models.UniqueConstraint(fields=["submission", "kind"], name="unique_submission_event"),
            models.UniqueConstraint(fields=["cancellation_request", "kind"], name="unique_cancellation_event"),
            models.UniqueConstraint(fields=["contract"], condition=models.Q(kind__in=["COMPLETED", "CANCELLED"]),
                                    name="one_contract_outcome"),
            models.CheckConstraint(condition=(
                # Pre-migration cancellations have no corresponding request.
                models.Q(submission__isnull=True, cancellation_request__isnull=True, kind__in=["COMPLETED", "CANCELLED"])
                | models.Q(submission__isnull=True, cancellation_request__isnull=False, kind__in=[
                    "CANCELLATION_REQUESTED", "CANCELLATION_DECLINED", "CANCELLATION_WITHDRAWN",
                    "CANCELLATION_OBSOLETE", "CANCELLED",
                ])
                | models.Q(submission__isnull=False, cancellation_request__isnull=True, kind__in=[
                    "SUBMITTED", "RESUBMITTED", "REVISION_REQUESTED", "APPROVED",
                ])), name="valid_execution_event"),
        ]
