from django.conf import settings
from django.db import models
from django.db.models import Q

from jobs.models import PublicResource


MAX_ATTEMPTS = 8


class Event(models.TextChoices):
    PROPOSAL_SUBMITTED = "PROPOSAL_SUBMITTED", "New proposal"
    PROPOSAL_REJECTED_BY_HIRE = "PROPOSAL_REJECTED_BY_HIRE", "Proposal not selected"
    HIRED = "HIRED", "Proposal accepted"
    NEGOTIATION_REQUESTED = "NEGOTIATION_REQUESTED", "Negotiation requested"
    NEGOTIATION_COUNTERED = "NEGOTIATION_COUNTERED", "Counteroffer received"
    NEGOTIATION_ACCEPTED = "NEGOTIATION_ACCEPTED", "Negotiation accepted"
    NEGOTIATION_DECLINED = "NEGOTIATION_DECLINED", "Negotiation declined"
    COUNTEROFFER_AGREED = "COUNTEROFFER_AGREED", "Counteroffer agreed"
    COUNTEROFFER_DECLINED = "COUNTEROFFER_DECLINED", "Counteroffer declined"
    MILESTONE_SUBMITTED = "MILESTONE_SUBMITTED", "Milestone submitted"
    MILESTONE_RESUBMITTED = "MILESTONE_RESUBMITTED", "Milestone resubmitted"
    MILESTONE_REVISION_REQUESTED = "MILESTONE_REVISION_REQUESTED", "Milestone revision requested"
    MILESTONE_APPROVED = "MILESTONE_APPROVED", "Milestone approved"
    CONTRACT_COMPLETED = "CONTRACT_COMPLETED", "Contract completed"
    CONTRACT_CANCELLED = "CONTRACT_CANCELLED", "Contract cancelled"
    CANCELLATION_REQUESTED = "CANCELLATION_REQUESTED", "Cancellation requested"
    CANCELLATION_WITHDRAWN = "CANCELLATION_WITHDRAWN", "Cancellation withdrawn"
    CANCELLATION_DECLINED = "CANCELLATION_DECLINED", "Cancellation declined"
    DISPUTE_OPENED = "DISPUTE_OPENED", "Dispute opened"
    DISPUTE_UNDER_REVIEW = "DISPUTE_UNDER_REVIEW", "Dispute under review"
    DISPUTE_EVIDENCE_ADDED = "DISPUTE_EVIDENCE_ADDED", "Dispute evidence added"
    DISPUTE_RESOLVED = "DISPUTE_RESOLVED", "Dispute resolved"


class Notification(PublicResource):
    recipient = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    event_type = models.CharField(max_length=40, choices=Event.choices)
    event_key = models.CharField(max_length=100)
    title = models.CharField(max_length=100)
    summary = models.CharField(max_length=400)
    bid = models.ForeignKey("jobs.Bid", on_delete=models.PROTECT, related_name="+")
    contract = models.ForeignKey("jobs.Contract", on_delete=models.PROTECT, null=True, related_name="+")
    negotiation = models.ForeignKey("jobs.NegotiationRequest", on_delete=models.PROTECT, null=True, related_name="+")
    milestone = models.ForeignKey("contracts.ContractMilestone", on_delete=models.PROTECT, null=True, related_name="+")
    cancellation_request = models.ForeignKey("contracts.CancellationRequest", on_delete=models.PROTECT,
                                             null=True, related_name="+")
    dispute = models.ForeignKey("contracts.Dispute", on_delete=models.PROTECT, null=True, related_name="+")
    created_at = models.DateTimeField(auto_now_add=True)
    read_at = models.DateTimeField(null=True)

    class Meta:
        ordering = ["-id"]
        constraints = [
            models.UniqueConstraint(fields=["recipient", "event_key"], name="notif_unique_recipient_event"),
            models.CheckConstraint(condition=Q(event_type__in=Event.values), name="notif_valid_event_type"),
        ]
        indexes = [
            models.Index(fields=["recipient", "-id"], name="notif_recipient_history"),
            models.Index(fields=["recipient", "-id"], condition=Q(read_at__isnull=True),
                         name="notif_recipient_unread"),
        ]


class DeliveryState(models.TextChoices):
    PENDING = "PENDING"
    SENDING = "SENDING"
    RETRY = "RETRY"
    SENT = "SENT"
    FAILED = "FAILED"


class EmailOutbox(models.Model):
    notification = models.OneToOneField(Notification, on_delete=models.PROTECT, related_name="email_intent")
    to_email = models.EmailField()
    from_email = models.CharField(max_length=320)
    subject = models.CharField(max_length=200)
    body = models.TextField()
    state = models.CharField(max_length=10, choices=DeliveryState.choices, default=DeliveryState.PENDING)
    attempts = models.PositiveSmallIntegerField(default=0)
    next_attempt_at = models.DateTimeField(null=True)
    claim_token = models.UUIDField(null=True, unique=True)
    lease_expires_at = models.DateTimeField(null=True)
    sent_at = models.DateTimeField(null=True)
    last_error_code = models.CharField(max_length=40, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(attempts__gte=0, attempts__lte=MAX_ATTEMPTS),
                                   name="outbox_bounded_attempts"),
            models.CheckConstraint(
                condition=(
                    Q(state=DeliveryState.PENDING, attempts=0, next_attempt_at__isnull=False,
                      claim_token__isnull=True, lease_expires_at__isnull=True, sent_at__isnull=True)
                    | Q(state=DeliveryState.RETRY, attempts__gt=0, attempts__lt=MAX_ATTEMPTS,
                        next_attempt_at__isnull=False, claim_token__isnull=True, lease_expires_at__isnull=True,
                        sent_at__isnull=True)
                    | Q(state=DeliveryState.SENDING, attempts__gt=0, next_attempt_at__isnull=True,
                        claim_token__isnull=False, lease_expires_at__isnull=False, sent_at__isnull=True)
                    | Q(state=DeliveryState.SENT, attempts__gt=0, next_attempt_at__isnull=True,
                        claim_token__isnull=True, lease_expires_at__isnull=True, sent_at__isnull=False)
                    | Q(state=DeliveryState.FAILED, attempts__gt=0, next_attempt_at__isnull=True,
                        claim_token__isnull=True, lease_expires_at__isnull=True, sent_at__isnull=True)
                ),
                name="outbox_valid_state_fields",
            ),
        ]
        indexes = [
            models.Index(fields=["next_attempt_at", "id"], condition=Q(state__in=[DeliveryState.PENDING, DeliveryState.RETRY]),
                         name="outbox_due_email"),
            models.Index(fields=["lease_expires_at", "id"], condition=Q(state=DeliveryState.SENDING),
                         name="outbox_expired_claim"),
        ]
