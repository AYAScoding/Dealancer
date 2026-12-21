from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from .models import Notification


class NotificationTarget(serializers.Serializer):
    bid_id = serializers.UUIDField(source="bid.public_id")
    contract_id = serializers.UUIDField(source="contract.public_id", allow_null=True)
    negotiation_id = serializers.UUIDField(source="negotiation.public_id", allow_null=True)
    milestone_id = serializers.UUIDField(source="milestone.public_id", allow_null=True)
    cancellation_request_id = serializers.UUIDField(source="cancellation_request.public_id", allow_null=True)
    dispute_id = serializers.UUIDField(source="dispute.public_id", allow_null=True)


class NotificationSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id")
    target = serializers.SerializerMethodField()

    @extend_schema_field(NotificationTarget)
    def get_target(self, notification):
        return NotificationTarget(notification).data

    class Meta:
        model = Notification
        fields = ("id", "event_type", "title", "summary", "created_at", "read_at", "target")


class NotificationCount(serializers.Serializer):
    unread_count = serializers.IntegerField()
