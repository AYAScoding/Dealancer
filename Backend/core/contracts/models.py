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


class Dispute(PublicResource):
    class Status(models.TextChoices):
        OPEN = "OPEN", "Open"
        UNDER_REVIEW = "UNDER_REVIEW", "Under review"
        RESOLVED = "RESOLVED", "Resolved"

    class Reason(models.TextChoices):
        CANCELLATION = "CANCELLATION", "Cancellation disagreement"
        EXCESSIVE_REVISIONS = "EXCESSIVE_REVISIONS", "Excessive revisions"
        SCOPE_VIOLATION = "SCOPE_VIOLATION", "Scope violation"
        DELIVERY_QUALITY = "DELIVERY_QUALITY", "Delivery quality"
        INACTIVITY = "INACTIVITY", "Inactivity"
        OTHER = "OTHER", "Other"

    class Resolution(models.TextChoices):
        RESUME = "RESUME", "Resume contract"
        REQUIRE_REVISION = "REQUIRE_REVISION", "Require revision"
        APPROVE_SUBMISSION = "APPROVE_SUBMISSION", "Approve submission"
        CANCEL = "CANCEL", "Cancel contract"

    contract = models.ForeignKey("jobs.Contract", on_delete=models.PROTECT, related_name="disputes")
    opened_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    reason = models.CharField(max_length=24, choices=Reason.choices)
    description = models.TextField()
    milestone = models.ForeignKey(ContractMilestone, null=True, on_delete=models.PROTECT)
    submission = models.ForeignKey(Submission, null=True, on_delete=models.PROTECT)
    cancellation_request = models.ForeignKey(CancellationRequest, null=True, on_delete=models.PROTECT)
    superseded_request = models.OneToOneField(CancellationRequest, null=True, on_delete=models.PROTECT,
                                             related_name="superseding_dispute")
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.OPEN)
    created_at = models.DateTimeField(auto_now_add=True)
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+")
    review_started_at = models.DateTimeField(null=True)
    resolved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+")
    resolution = models.CharField(max_length=24, choices=Resolution.choices, blank=True)
    explanation = models.TextField(blank=True)
    resolved_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-pk"]
        permissions = [("moderate_dispute", "Inspect and adjudicate contract disputes")]
        constraints = [
            models.UniqueConstraint(fields=["contract"], condition=models.Q(status__in=["OPEN", "UNDER_REVIEW"]),
                                    name="one_unresolved_dispute"),
            models.CheckConstraint(condition=models.Q(description__regex=r"\S", reason__in=[
                "CANCELLATION", "EXCESSIVE_REVISIONS", "SCOPE_VIOLATION", "DELIVERY_QUALITY", "INACTIVITY", "OTHER",
            ]), name="valid_dispute_reason"),
            models.CheckConstraint(condition=(
                models.Q(status="OPEN", review_started_at__isnull=True, reviewed_by__isnull=True)
                | models.Q(status__in=["UNDER_REVIEW", "RESOLVED"], reviewed_by__isnull=False,
                           review_started_at__isnull=False, review_started_at__gte=models.F("created_at"))
            ), name="valid_dispute_review"),
            models.CheckConstraint(condition=(
                models.Q(status__in=["OPEN", "UNDER_REVIEW"], resolution="", explanation="",
                         resolved_at__isnull=True, resolved_by__isnull=True)
                | (models.Q(status="RESOLVED", resolved_at__isnull=False, resolved_by__isnull=False,
                            explanation__regex=r"\S", resolved_at__gte=models.F("review_started_at"))
                   & (models.Q(resolution__in=["RESUME", "CANCEL"])
                      | models.Q(resolution__in=["REQUIRE_REVISION", "APPROVE_SUBMISSION"], submission__isnull=False)))
            ), name="valid_dispute_resolution"),
        ]


class DisputeStatement(PublicResource):
    dispute = models.ForeignKey(Dispute, on_delete=models.PROTECT, related_name="statements")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    text = models.TextField()
    attachment_count = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-pk"]
        constraints = [models.CheckConstraint(condition=models.Q(text__regex=r"\S"), name="nonempty_statement")]


class DisputeAttachment(PublicResource):
    statement = models.ForeignKey(DisputeStatement, on_delete=models.PROTECT, related_name="attachments")
    position = models.PositiveIntegerField()
    storage_key = models.CharField(max_length=128, unique=True, editable=False)
    filename = models.CharField(max_length=255)
    size = models.PositiveBigIntegerField()
    content_type = models.CharField(max_length=100)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["statement", "position"], name="dispute_file_position"),
            models.CheckConstraint(condition=models.Q(position__gte=1, size__gte=1), name="valid_dispute_file"),
        ]


class ContractActivity(PublicResource):
    class Kind(models.TextChoices):
        SUBMITTED = "SUBMITTED", "Submitted"
        RESUBMITTED = "RESUBMITTED", "Resubmitted"
        REVISION_REQUESTED = "REVISION_REQUESTED", "Revision requested"
        APPROVED = "APPROVED", "Approved"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"
        DISPUTE_OPENED = "DISPUTE_OPENED", "Dispute opened"
        DISPUTE_REVIEW = "DISPUTE_REVIEW", "Dispute under review"
        DISPUTE_STATEMENT = "DISPUTE_STATEMENT", "Statement added"
        DISPUTE_RESOLVED = "DISPUTE_RESOLVED", "Dispute resolved"
        CANCELLATION_REQUESTED = "CANCELLATION_REQUESTED", "Cancellation requested"
        CANCELLATION_DECLINED = "CANCELLATION_DECLINED", "Cancellation declined"
        CANCELLATION_WITHDRAWN = "CANCELLATION_WITHDRAWN", "Cancellation withdrawn"
        CANCELLATION_OBSOLETE = "CANCELLATION_OBSOLETE", "Cancellation obsolete"

    contract = models.ForeignKey("jobs.Contract", on_delete=models.PROTECT, related_name="activities")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    submission = models.ForeignKey(Submission, on_delete=models.PROTECT, null=True, related_name="activities")
    cancellation_request = models.ForeignKey(CancellationRequest, on_delete=models.PROTECT, null=True,
                                             related_name="activities")
    dispute = models.ForeignKey(Dispute, on_delete=models.PROTECT, null=True, related_name="activities")
    statement = models.OneToOneField(DisputeStatement, on_delete=models.PROTECT, null=True, related_name="activity")
    kind = models.CharField(max_length=24, choices=Kind.choices)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-pk"]
        indexes = [models.Index(fields=["contract", "-id"], name="contract_activity_order")]
        constraints = [
            models.CheckConstraint(condition=(
                models.Q(statement__isnull=False, kind="DISPUTE_STATEMENT")
                | (models.Q(statement__isnull=True) & ~models.Q(kind="DISPUTE_STATEMENT"))
            ), name="statement_event_has_statement"),
            models.UniqueConstraint(fields=["dispute", "kind"], condition=models.Q(statement__isnull=True),
                                    name="unique_dispute_transition"),
            models.UniqueConstraint(fields=["submission", "kind"], name="unique_submission_event"),
            models.UniqueConstraint(fields=["cancellation_request", "kind"], name="unique_cancellation_event"),
            models.UniqueConstraint(fields=["contract"], condition=models.Q(kind__in=["COMPLETED", "CANCELLED"]),
                                    name="one_contract_outcome"),
            models.CheckConstraint(condition=(
                models.Q(dispute__isnull=False, submission__isnull=True, cancellation_request__isnull=True,
                         kind__in=["DISPUTE_OPENED", "DISPUTE_REVIEW", "DISPUTE_RESOLVED", "DISPUTE_STATEMENT"])
                # Pre-migration cancellations have no corresponding request.
                | models.Q(submission__isnull=True, cancellation_request__isnull=True, kind__in=["COMPLETED", "CANCELLED"])
                | models.Q(submission__isnull=True, cancellation_request__isnull=False, kind__in=[
                    "CANCELLATION_REQUESTED", "CANCELLATION_DECLINED", "CANCELLATION_WITHDRAWN",
                    "CANCELLATION_OBSOLETE", "CANCELLED",
                ])
                | models.Q(submission__isnull=False, cancellation_request__isnull=True, kind__in=[
                    "SUBMITTED", "RESUBMITTED", "REVISION_REQUESTED", "APPROVED",
                ])), name="valid_execution_event"),
        ]
