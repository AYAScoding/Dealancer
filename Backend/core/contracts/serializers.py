from urllib.parse import urlsplit

from django.conf import settings
from django.core.validators import URLValidator
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from jobs.serializers import PublicUUIDField
from .models import (
    CancellationRequest, ContractActivity, ContractMilestone, Submission, SubmissionAttachment, SubmissionReview,
)
from .storage import validate_upload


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
        if milestone.status in ("APPROVED", "CANCELLED_WITH_CONTRACT", "CLOSED_WITH_CONTRACT"):
            return "CLOSED"
        if milestone.deadline is None:
            return "UNKNOWN"
        return "OVERDUE" if milestone.deadline <= timezone.now() else "UPCOMING"


@extend_schema_field(OpenApiTypes.BINARY)
class UploadField(serializers.FileField):
    pass


class SubmissionInput(serializers.Serializer):
    description = serializers.CharField(max_length=10000)
    links = serializers.ListField(child=serializers.CharField(max_length=2048, validators=[
        URLValidator(schemes=["https", "http"])]), max_length=10, required=False, default=list)
    files = serializers.ListField(child=UploadField(), required=False, default=list)
    previous_submission_id = PublicUUIDField(required=False)

    def validate_links(self, links):
        for link in links:
            if urlsplit(link).username is not None or "\\" in link or any(ord(char) < 32 for char in link):
                raise serializers.ValidationError("Use HTTP(S) links without embedded credentials.")
        return links

    def validate_files(self, files):
        if len(files) > settings.SUBMISSION_MAX_FILES:
            raise serializers.ValidationError(f"Upload at most {settings.SUBMISSION_MAX_FILES} files.")
        return [validate_upload(upload) for upload in files]

    def validate(self, attrs):
        if set(self.initial_data) - self.fields.keys():
            raise serializers.ValidationError("Unexpected submission field.")
        return attrs


class ReviewInput(serializers.Serializer):
    version = serializers.IntegerField(min_value=1)
    decision = serializers.ChoiceField(choices=SubmissionReview.Decision.choices)
    comment = serializers.CharField(max_length=4000, required=False, allow_blank=True, default="")

    def validate(self, attrs):
        if set(self.initial_data) - self.fields.keys():
            raise serializers.ValidationError("Unexpected review field.")
        if attrs["decision"] == "REQUEST_REVISION" and not attrs["comment"]:
            raise serializers.ValidationError({"comment": "Explain what needs revision."})
        return attrs


class AttachmentSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = SubmissionAttachment
        fields = ["id", "filename", "size", "content_type"]
        read_only_fields = fields


class ReviewSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = SubmissionReview
        fields = ["id", "decision", "comment", "created_at"]
        read_only_fields = fields


class SubmissionSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    attachments = AttachmentSerializer(many=True, read_only=True)
    review = ReviewSerializer(read_only=True, allow_null=True)

    class Meta:
        model = Submission
        fields = ["id", "version", "description", "links", "attachments", "review", "created_at"]
        read_only_fields = fields


class ActivitySerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    actor_id = serializers.UUIDField(read_only=True)
    cancellation_request_id = serializers.UUIDField(source="cancellation_request.public_id",
                                                    read_only=True, allow_null=True)
    submission_id = serializers.UUIDField(source="submission.public_id", read_only=True, allow_null=True)
    milestone_id = serializers.UUIDField(source="submission.milestone.public_id", read_only=True, allow_null=True)

    class Meta:
        model = ContractActivity
        fields = ["id", "kind", "actor_id", "milestone_id", "submission_id", "cancellation_request_id", "created_at"]
        read_only_fields = fields


class CancellationInput(serializers.Serializer):
    reason = serializers.CharField(max_length=5000)

    def validate(self, attrs):
        if set(self.initial_data) - self.fields.keys():
            raise serializers.ValidationError("Unexpected cancellation field.")
        return attrs


class CancellationResponseInput(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["APPROVE", "DECLINE"])
    comment = serializers.CharField(max_length=5000, required=False, allow_blank=True)

    def validate(self, attrs):
        if set(self.initial_data) - self.fields.keys():
            raise serializers.ValidationError("Unexpected response field.")
        return attrs


class CancellationSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    contract = serializers.UUIDField(source="contract.public_id", read_only=True)
    requester_id = serializers.UUIDField(read_only=True)
    responder_id = serializers.UUIDField(read_only=True, allow_null=True)

    class Meta:
        model = CancellationRequest
        fields = ["id", "contract", "requester_id", "reason", "status", "responder_id", "response_comment",
                  "created_at", "resolved_at"]
        read_only_fields = fields
