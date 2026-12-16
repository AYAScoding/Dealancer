import uuid

from django.contrib.postgres.functions import RandomUUID
from django.db import models
from django.conf import settings
from django.core.validators import MinValueValidator, MaxValueValidator


class Category(models.Model):
    """
    Flat category list for jobs (e.g. "Web Development", "Design").
    Kept simple intentionally — a nested tree adds complexity with little
    early-stage benefit. Easy to extend later with a parent FK.
    """
    name = models.CharField(max_length=100, unique=True)
    slug = models.SlugField(unique=True)

    class Meta:
        verbose_name_plural = "categories"

    def __str__(self):
        return self.name


class PublicResource(models.Model):
    public_id = models.UUIDField(default=uuid.uuid4, db_default=RandomUUID(), unique=True, editable=False)

    class Meta:
        abstract = True


class Job(PublicResource):
    class Status(models.TextChoices):
        OPEN = "OPEN", "Open"
        IN_PROGRESS = "IN_PROGRESS", "In Progress"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"

    class BudgetType(models.TextChoices):
        FIXED = "FIXED", "Fixed Price"
        HOURLY = "HOURLY", "Hourly Rate"

    # Ownership
    client = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="posted_jobs",
        # We store the User, not ClientProfile, so JWT identity maps directly.
        # ClientProfile is reachable via user.client_profile.
    )

    # Core fields
    title = models.CharField(max_length=255)
    description = models.TextField()
    from users.models import SkillCategory

    categories = models.ManyToManyField(
        SkillCategory,
        blank=True,
        related_name="jobs",
    )
    skills_required = models.ManyToManyField(
        "users.Skill",  # Reuse the Skill model from your existing skill system
        blank=True,
        related_name="jobs",
    )

    # Budget
    budget_type = models.CharField(max_length=10, choices=BudgetType.choices, default=BudgetType.FIXED)
    budget_min = models.DecimalField(max_digits=10, decimal_places=2, validators=[MinValueValidator(0)])
    budget_max = models.DecimalField(max_digits=10, decimal_places=2, validators=[MinValueValidator(0)])

    # Timeline
    deadline = models.DateField(null=True, blank=True)

    # State machine
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.OPEN)

    # Metadata
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return self.title


class Bid(PublicResource):
    class Status(models.TextChoices):
        PENDING = "PENDING", "Pending"
        ACCEPTED = "ACCEPTED", "Accepted"
        REJECTED = "REJECTED", "Rejected"
        WITHDRAWN = "WITHDRAWN", "Withdrawn"

    job = models.ForeignKey(Job, on_delete=models.CASCADE, related_name="bids")
    freelancer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="submitted_bids",
    )

    current_version = models.ForeignKey(
        "ProposalVersion", null=True, on_delete=models.PROTECT, related_name="+"
    )

    # Compatibility mirrors for legacy columns. Published terms live on ProposalVersion.
    cover_letter = models.TextField()
    proposed_amount = models.DecimalField(
        max_digits=10, decimal_places=2, validators=[MinValueValidator(0)]
    )
    estimated_days = models.PositiveIntegerField(validators=[MinValueValidator(1)])

    # State
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)

    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=models.Q(estimated_days__gte=1), name="bid_duration_at_least_one_day"),
        ]
        # Critical: one bid per freelancer per job
        unique_together = [("job", "freelancer")]
        ordering = ["-created_at"]

    @property
    def milestones(self):
        return self.current_version.milestones

    def __str__(self):
        return f"Bid by {self.freelancer} on {self.job}"


class ProposalVersion(PublicResource):
    bid = models.ForeignKey(Bid, on_delete=models.PROTECT, related_name="versions")
    number = models.PositiveIntegerField()
    imported = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    budget_type = models.CharField(max_length=10, choices=Job.BudgetType.choices)
    cover_letter = models.TextField()
    proposed_amount = models.DecimalField(max_digits=10, decimal_places=2)
    estimated_days = models.PositiveIntegerField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["bid", "number"], name="proposal_version_per_bid"),
            models.CheckConstraint(condition=models.Q(number__gte=1, estimated_days__gte=1, proposed_amount__gte=0),
                                   name="valid_proposal_terms"),
        ]


class ProposedMilestone(PublicResource):
    version = models.ForeignKey(ProposalVersion, on_delete=models.PROTECT, related_name="milestones")
    position = models.PositiveIntegerField()
    scope = models.TextField()
    due_day = models.PositiveIntegerField()
    amount = models.DecimalField(max_digits=10, decimal_places=2, null=True)

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["version", "position"], name="milestone_position_per_version"),
            models.CheckConstraint(condition=models.Q(position__gte=1, due_day__gte=1, amount__gte=0),
                                   name="valid_milestone_terms"),
        ]


class Contract(PublicResource):
    class Status(models.TextChoices):
        ACTIVE = "ACTIVE", "Active"
        COMPLETED = "COMPLETED", "Completed"
        CANCELLED = "CANCELLED", "Cancelled"

    client = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="client_contracts",
    )
    freelancer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="freelancer_contracts",
    )
    job = models.OneToOneField(Job, on_delete=models.CASCADE, related_name="contract")
    hired_version = models.ForeignKey(ProposalVersion, on_delete=models.PROTECT, related_name="contracts")
    accepted_bid = models.OneToOneField(Bid, on_delete=models.PROTECT, related_name="contract")
    amount = models.DecimalField(max_digits=10, decimal_places=2, validators=[MinValueValidator(0)])
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at"]

    def __str__(self):
        return f"Contract for {self.job}"

class NegotiationRequest(PublicResource):
    class State(models.TextChoices):
        AWAITING_FREELANCER = "AWAITING_FREELANCER"
        AWAITING_CLIENT = "AWAITING_CLIENT"
        AGREED = "AGREED"
        DECLINED = "DECLINED"
        SUPERSEDED = "SUPERSEDED"
        CLOSED = "CLOSED"

    class Response(models.TextChoices):
        ACCEPT = "ACCEPT"
        COUNTER = "COUNTER"
        DECLINE = "DECLINE"

    unresolved = (State.AWAITING_FREELANCER, State.AWAITING_CLIENT)
    bid = models.ForeignKey(Bid, on_delete=models.PROTECT, related_name="negotiations")
    target_version = models.ForeignKey(ProposalVersion, on_delete=models.PROTECT, related_name="+")
    client_comment = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)
    state = models.CharField(max_length=20, choices=State, default=State.AWAITING_FREELANCER)
    response = models.CharField(max_length=8, choices=Response, blank=True)
    response_comment = models.TextField(blank=True)
    response_version = models.ForeignKey(ProposalVersion, null=True, on_delete=models.PROTECT, related_name="+")
    responded_at = models.DateTimeField(null=True)
    resolved_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["bid"], condition=models.Q(state__in=["AWAITING_FREELANCER", "AWAITING_CLIENT"]),
                                    name="one_unresolved_negotiation_per_bid"),
            models.CheckConstraint(
                condition=(models.Q(state__in=["AWAITING_FREELANCER", "AWAITING_CLIENT"], resolved_at__isnull=True)
                           | models.Q(state__in=["AGREED", "DECLINED", "SUPERSEDED", "CLOSED"], resolved_at__isnull=False)),
                name="negotiation_resolution_matches_state",
            ),
        ]
