from django.db import models

from jobs.models import PublicResource


class ContractMilestone(PublicResource):
    class Status(models.TextChoices):
        OPEN = "OPEN", "Open"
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
                "OPEN", "CLOSED_WITH_CONTRACT", "CANCELLED_WITH_CONTRACT",
            ]), name="execution_valid_status"),
        ]
