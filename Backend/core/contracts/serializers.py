from django.utils import timezone
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from .models import ContractMilestone


class ContractMilestoneSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    contract = serializers.UUIDField(source="contract.public_id", read_only=True)
    source_milestone = serializers.UUIDField(source="source.public_id", read_only=True)
    deadline_state = serializers.SerializerMethodField()

    class Meta:
        model = ContractMilestone
        fields = ["id", "contract", "source_milestone", "title", "scope", "amount", "position",
                  "deadline", "status", "deadline_state"]
        read_only_fields = fields

    @extend_schema_field(serializers.ChoiceField(choices=["CLOSED", "UNKNOWN", "UPCOMING", "OVERDUE"]))
    def get_deadline_state(self, milestone):
        if milestone.status != ContractMilestone.Status.OPEN:
            return "CLOSED"
        if milestone.deadline is None:
            return "UNKNOWN"
        return "OVERDUE" if milestone.deadline <= timezone.now() else "UPCOMING"
