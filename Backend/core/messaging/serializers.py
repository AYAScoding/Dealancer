from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from .models import MESSAGE_LIMIT, Conversation, Message
from .services import matching_contract, messaging_window


class MessageInput(serializers.Serializer):
    body = serializers.CharField(max_length=MESSAGE_LIMIT, trim_whitespace=False)
    client_message_id = serializers.UUIDField()

    def to_internal_value(self, data):
        if isinstance(data, dict) and "body" in data and not isinstance(data["body"], str):
            raise serializers.ValidationError({"body": "Enter plain text."})
        return super().to_internal_value(data)

    def validate_body(self, value):
        if not value.strip():
            raise serializers.ValidationError("Enter a nonblank message.")
        try:
            value.encode("utf-8")
        except UnicodeEncodeError as exc:
            raise serializers.ValidationError("Enter valid Unicode text.") from exc
        return value


class ReadInput(serializers.Serializer):
    through_message_id = serializers.UUIDField()


class SearchQuery(serializers.Serializer):
    q = serializers.CharField(required=False, min_length=2, max_length=100)


class HistoryQuery(SearchQuery):
    before = serializers.UUIDField(required=False)
    after = serializers.UUIDField(required=False)

    def validate(self, attrs):
        if "before" in attrs and "after" in attrs:
            raise serializers.ValidationError("Use either before or after.")
        return attrs


class MessageSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id")
    conversation_id = serializers.UUIDField(source="conversation.public_id")
    sender_id = serializers.UUIDField()

    class Meta:
        model = Message
        fields = ("id", "conversation_id", "sender_id", "body", "created_at", "client_message_id")

    def to_representation(self, instance):
        result = super().to_representation(instance)
        if instance.sender_id != self.context["request"].user.pk:
            result.pop("client_message_id")
        return result


class CounterpartSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    display_name = serializers.CharField()
    photo_url = serializers.ImageField(read_only=True, allow_null=True)


class MessagePreviewSerializer(serializers.Serializer):
    id = serializers.UUIDField()
    sender_id = serializers.UUIDField()
    body = serializers.CharField()
    created_at = serializers.DateTimeField()


class ConversationSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id")
    bid_id = serializers.UUIDField(source="bid.public_id")
    job_id = serializers.UUIDField(source="bid.job.public_id")
    job_title = serializers.CharField(source="bid.job.title")
    contract_id = serializers.SerializerMethodField()
    counterpart = serializers.SerializerMethodField()
    last_message = serializers.SerializerMethodField()
    unread_count = serializers.IntegerField()
    can_send = serializers.SerializerMethodField()
    send_block_reason = serializers.SerializerMethodField()

    class Meta:
        model = Conversation
        fields = ("id", "bid_id", "job_id", "job_title", "contract_id", "counterpart", "created_at",
                  "last_message_at", "last_message", "unread_count", "can_send", "send_block_reason")

    def get_contract_id(self, conversation) -> str | None:
        bid = conversation.bid
        contract = getattr(bid.job, "contract", None)
        return str(contract.public_id) if matching_contract(bid, contract) else None

    @extend_schema_field(CounterpartSerializer)
    def get_counterpart(self, conversation):
        bid = conversation.bid
        user = self.context["request"].user
        if user.pk == bid.job.client_id:
            counterpart = bid.freelancer
            profile = getattr(counterpart, "freelancer_profile", None)
        else:
            counterpart = bid.job.client
            profile = getattr(counterpart, "client_profile", None)
        return CounterpartSerializer({
            "id": counterpart.pk,
            "display_name": counterpart.get_full_name(),
            "photo_url": profile.photo if profile else None,
        }, context=self.context).data

    @extend_schema_field(MessagePreviewSerializer(allow_null=True))
    def get_last_message(self, conversation):
        if conversation.latest_id is None:
            return None
        return MessagePreviewSerializer({
            "id": conversation.latest_id, "sender_id": conversation.latest_sender,
            "body": conversation.latest_body, "created_at": conversation.last_message_at,
        }).data

    def get_can_send(self, conversation) -> bool:
        bid = conversation.bid
        return messaging_window(bid, getattr(bid.job, "contract", None)) is not None

    def get_send_block_reason(self, conversation) -> str | None:
        return None if self.get_can_send(conversation) else "marketplace_read_only"


class InitiationResult(serializers.Serializer):
    conversation = ConversationSerializer()
    message = MessageSerializer()


class HistoryResult(serializers.Serializer):
    next = serializers.URLField(allow_null=True)
    results = MessageSerializer(many=True)


class ReadResult(serializers.Serializer):
    through_message_id = serializers.UUIDField()
    unread_count = serializers.IntegerField()


class UnreadResult(serializers.Serializer):
    unread_messages = serializers.IntegerField()
    unread_conversations = serializers.IntegerField()
