from urllib.parse import urlsplit

from django.conf import settings
from django.core.validators import URLValidator
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from jobs.serializers import PublicUUIDField
from .models import (
    CancellationRequest, ContractActivity, ContractMilestone, Dispute, DisputeAttachment, DisputeStatement,
    Submission, SubmissionAttachment, SubmissionReview,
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


class PrivateFilesInput(serializers.Serializer):
    files = serializers.ListField(child=UploadField(), required=False, default=list)

    def validate_files(self, files):
        if len(files) > settings.SUBMISSION_MAX_FILES:
            raise serializers.ValidationError(f"Upload at most {settings.SUBMISSION_MAX_FILES} files.")
        return [validate_upload(upload) for upload in files]


class SubmissionInput(PrivateFilesInput):
    description = serializers.CharField(max_length=10000)
    links = serializers.ListField(child=serializers.CharField(max_length=2048, validators=[
        URLValidator(schemes=["https", "http"])]), max_length=10, required=False, default=list)
    previous_submission_id = PublicUUIDField(required=False)

    def validate_links(self, links):
        for link in links:
            if urlsplit(link).username is not None or "\\" in link or any(ord(char) < 32 for char in link):
                raise serializers.ValidationError("Use HTTP(S) links without embedded credentials.")
        return links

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
    dispute_id = serializers.UUIDField(source="dispute.public_id", read_only=True, allow_null=True)
    statement_id = serializers.UUIDField(source="statement.public_id", read_only=True, allow_null=True)
    cancellation_request_id = serializers.UUIDField(source="cancellation_request.public_id",
                                                    read_only=True, allow_null=True)
    submission_id = serializers.UUIDField(source="submission.public_id", read_only=True, allow_null=True)
    milestone_id = serializers.UUIDField(source="submission.milestone.public_id", read_only=True, allow_null=True)

    class Meta:
        model = ContractActivity
        fields = ["id", "kind", "actor_id", "milestone_id", "submission_id", "cancellation_request_id",
                  "dispute_id", "statement_id", "created_at"]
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


class DisputeInput(serializers.Serializer):
    reason = serializers.ChoiceField(choices=Dispute.Reason.choices)
    description = serializers.CharField(max_length=10000)
    milestone_id = PublicUUIDField(required=False)
    cancellation_request_id = PublicUUIDField(required=False)

    def validate(self, attrs):
        if set(self.initial_data) - self.fields.keys():
            raise serializers.ValidationError("Unexpected dispute field.")
        return attrs


class StatementInput(PrivateFilesInput):
    text = serializers.CharField(max_length=10000)

    def validate(self, attrs):
        if set(self.initial_data) - self.fields.keys():
            raise serializers.ValidationError("Unexpected statement field.")
        return attrs


class ResolutionInput(serializers.Serializer):
    resolution = serializers.ChoiceField(choices=Dispute.Resolution.choices)
    explanation = serializers.CharField(max_length=4000)
    latest_statement_id = PublicUUIDField(required=False)
    submission_id = PublicUUIDField(required=False)
    version = serializers.IntegerField(min_value=1, required=False)

    def validate(self, attrs):
        if set(self.initial_data) - self.fields.keys():
            raise serializers.ValidationError("Unexpected resolution field.")
        supplied = {"submission_id", "version"} & attrs.keys()
        if attrs["resolution"] in ("REQUIRE_REVISION", "APPROVE_SUBMISSION"):
            if len(supplied) != 2:
                raise serializers.ValidationError("Provide the disputed submission_id and version.")
        elif supplied:
            raise serializers.ValidationError("This resolution does not target a submission.")
        return attrs


class EvidenceFileSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)

    class Meta:
        model = DisputeAttachment
        fields = ["id", "filename", "size", "content_type", "created_at"]
        read_only_fields = fields


class StatementSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    author_id = serializers.UUIDField(read_only=True)
    attachments = EvidenceFileSerializer(many=True, read_only=True)

    class Meta:
        model = DisputeStatement
        fields = ["id", "author_id", "text", "attachments", "created_at"]
        read_only_fields = fields


class DisputeSerializer(serializers.ModelSerializer):
    id = serializers.UUIDField(source="public_id", read_only=True)
    contract = serializers.UUIDField(source="contract.public_id", read_only=True)
    opened_by_id = serializers.UUIDField(read_only=True)
    reviewed_by_id = serializers.UUIDField(read_only=True, allow_null=True)
    resolved_by_id = serializers.UUIDField(read_only=True, allow_null=True)
    milestone_id = serializers.UUIDField(source="milestone.public_id", read_only=True, allow_null=True)
    submission_id = serializers.UUIDField(source="submission.public_id", read_only=True, allow_null=True)
    cancellation_request_id = serializers.UUIDField(source="cancellation_request.public_id", read_only=True, allow_null=True)
    superseded_request_id = serializers.UUIDField(source="superseded_request.public_id", read_only=True, allow_null=True)

    class Meta:
        model = Dispute
        fields = ["id", "contract", "opened_by_id", "reason", "description", "milestone_id", "submission_id",
                  "cancellation_request_id", "superseded_request_id", "status", "created_at", "reviewed_by_id",
                  "review_started_at", "resolved_by_id", "resolution", "explanation", "resolved_at"]
        read_only_fields = fields


class DisputeDetailSerializer(DisputeSerializer):
    milestone = ContractMilestoneSerializer(read_only=True, allow_null=True)
    submission = SubmissionSerializer(read_only=True, allow_null=True)
    cancellation_request = CancellationSerializer(read_only=True, allow_null=True)
    client_id = serializers.UUIDField(source="contract.client_id", read_only=True)
    freelancer_id = serializers.UUIDField(source="contract.freelancer_id", read_only=True)

    class Meta(DisputeSerializer.Meta):
        fields = DisputeSerializer.Meta.fields + [
            "client_id", "freelancer_id", "milestone", "submission", "cancellation_request",
        ]
        read_only_fields = fields
