from django.core.files.storage import storages
from django.http import FileResponse, Http404
from django.db.models import Q
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import extend_schema
from rest_framework import permissions, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.pagination import PageNumberPagination
from rest_framework.parsers import JSONParser, MultiPartParser
from rest_framework.response import Response

from . import cancellations, deliveries, disputes
from .models import Dispute
from .serializers import (
    ActivitySerializer, CancellationInput, CancellationResponseInput, CancellationSerializer,
    DisputeDetailSerializer, DisputeInput, DisputeSerializer, ResolutionInput, ReviewInput, ReviewSerializer,
    StatementInput, StatementSerializer, SubmissionInput, SubmissionSerializer,
)
from .storage import StorageUnavailable


class HistoryPagination(PageNumberPagination):
    page_size = 20


SUBMISSIONS = "milestones/<uuid:milestone_id>/submissions"
SUBMISSION = SUBMISSIONS + "/<uuid:submission_id>"


class DeliveryActions:
    """ContractViewSet resolves the participant-scoped parent for each action."""

    @extend_schema(methods=["GET"], responses=SubmissionSerializer(many=True))
    @extend_schema(methods=["POST"], request=SubmissionInput, responses={201: SubmissionSerializer})
    @action(detail=True, methods=["get", "post"], url_path=SUBMISSIONS,
            pagination_class=HistoryPagination, parser_classes=[JSONParser, MultiPartParser])
    def submissions(self, request, milestone_id, **kwargs):
        contract = self.get_object()
        milestone = get_object_or_404(contract.execution_milestones, public_id=milestone_id)
        if request.method == "POST":
            if request.user.pk != contract.freelancer_id:
                raise PermissionDenied("Only the assigned freelancer can submit work.")
            data = SubmissionInput(data=request.data)
            data.is_valid(raise_exception=True)
            result = deliveries.submit(request.user, contract, milestone_id, **data.validated_data)
            return Response(SubmissionSerializer(result).data, status=201)
        rows = milestone.submissions.select_related("review").prefetch_related("attachments")
        return self.get_paginated_response(SubmissionSerializer(self.paginate_queryset(rows), many=True).data)

    @extend_schema(responses=SubmissionSerializer)
    @action(detail=True, methods=["get"], url_path=SUBMISSION)
    def submission(self, request, milestone_id, submission_id, **kwargs):
        milestone = get_object_or_404(self.get_object().execution_milestones, public_id=milestone_id)
        submission = get_object_or_404(milestone.submissions, public_id=submission_id)
        return Response(SubmissionSerializer(submission).data)

    @extend_schema(request=ReviewInput, responses={201: ReviewSerializer})
    @action(detail=True, methods=["post"], url_path=SUBMISSION + "/review")
    def review_submission(self, request, milestone_id, submission_id, **kwargs):
        contract = self.get_object()
        if request.user.pk != contract.client_id:
            raise PermissionDenied("Only the contract client can review work.")
        data = ReviewInput(data=request.data)
        data.is_valid(raise_exception=True)
        result = deliveries.review(request.user, contract, milestone_id, submission_id, **data.validated_data)
        return Response(ReviewSerializer(result).data, status=201)

    @extend_schema(responses={(200, "application/octet-stream"): OpenApiTypes.BINARY})
    @action(detail=True, methods=["get"], url_path=SUBMISSION + "/attachments/<uuid:attachment_id>/download")
    def download_attachment(self, request, milestone_id, submission_id, attachment_id, **kwargs):
        milestone = get_object_or_404(self.get_object().execution_milestones, public_id=milestone_id)
        submission = get_object_or_404(milestone.submissions, public_id=submission_id)
        attachment = get_object_or_404(submission.attachments, public_id=attachment_id)
        return private_download(attachment)

    @extend_schema(responses=ActivitySerializer(many=True))
    @action(detail=True, methods=["get"], pagination_class=HistoryPagination)
    def activity(self, request, **kwargs):
        rows = self.get_object().activities.select_related(
            "submission__milestone", "cancellation_request", "dispute", "statement"
        )
        return self.get_paginated_response(ActivitySerializer(self.paginate_queryset(rows), many=True).data)


class CancellationActions:
    @extend_schema(methods=["GET"], responses=CancellationSerializer(many=True))
    @extend_schema(methods=["POST"], request=CancellationInput, responses={201: CancellationSerializer})
    @action(detail=True, methods=["get", "post"], url_path="cancellations", pagination_class=HistoryPagination)
    def cancellation_history(self, request, **kwargs):
        contract = self.get_object()
        if request.method == "POST":
            data = CancellationInput(data=request.data)
            data.is_valid(raise_exception=True)
            result = cancellations.request_cancellation(request.user, contract, **data.validated_data)
            return Response(CancellationSerializer(result).data, status=201)
        page = self.paginate_queryset(contract.cancellation_requests.all())
        return self.get_paginated_response(CancellationSerializer(page, many=True).data)

    @extend_schema(request=CancellationResponseInput, responses=CancellationSerializer)
    @action(detail=True, methods=["post"], url_path="cancellations/<uuid:request_id>/respond")
    def respond_cancellation(self, request, request_id, **kwargs):
        contract = self.get_object()
        data = CancellationResponseInput(data=request.data)
        data.is_valid(raise_exception=True)
        result = cancellations.respond(request.user, contract, request_id, **data.validated_data)
        return Response(CancellationSerializer(result).data)

    @extend_schema(request=None, responses=CancellationSerializer)
    @action(detail=True, methods=["post"], url_path="cancellations/<uuid:request_id>/withdraw")
    def withdraw_cancellation(self, request, request_id, **kwargs):
        result = cancellations.respond(request.user, self.get_object(), request_id, decision="WITHDRAW")
        return Response(CancellationSerializer(result).data)


def private_download(attachment):
    try:
        stream = storages["deliveries"].open(attachment.storage_key, "rb")
    except FileNotFoundError:
        raise Http404("Attachment unavailable.")
    except OSError as error:
        raise StorageUnavailable() from error
    response = FileResponse(stream, as_attachment=True, filename=attachment.filename,
                            content_type="application/octet-stream")
    response["Cache-Control"] = "private, no-store"
    response["X-Content-Type-Options"] = "nosniff"
    return response


class DisputeActions:
    @extend_schema(methods=["GET"], responses=DisputeSerializer(many=True))
    @extend_schema(methods=["POST"], request=DisputeInput, responses={201: DisputeSerializer})
    @action(detail=True, methods=["get", "post"], url_path="disputes", pagination_class=HistoryPagination)
    def contract_disputes(self, request, **kwargs):
        contract = self.get_object()
        if request.method == "POST":
            data = DisputeInput(data=request.data)
            data.is_valid(raise_exception=True)
            result = disputes.open_dispute(request.user, contract, **data.validated_data)
            return Response(DisputeSerializer(result).data, status=201)
        rows = dispute_rows().filter(contract=contract)
        return self.get_paginated_response(DisputeSerializer(self.paginate_queryset(rows), many=True).data)


def dispute_rows():
    return Dispute.objects.select_related("contract", "milestone", "submission", "cancellation_request",
                                         "superseded_request")


class DisputeViewSet(viewsets.ReadOnlyModelViewSet):
    lookup_field = "public_id"
    lookup_value_converter = "uuid"
    serializer_class = DisputeSerializer
    permission_classes = [permissions.IsAuthenticated]
    pagination_class = HistoryPagination

    def get_queryset(self):
        user = self.request.user
        if not user.is_authenticated or not user.is_active:
            return Dispute.objects.none()
        rows = dispute_rows()
        if disputes.is_moderator(user):
            return rows
        if not user.is_profile_complete:
            return rows.none()
        return rows.filter(Q(contract__client=user) | Q(contract__freelancer=user))

    def get_serializer_class(self):
        return DisputeDetailSerializer if self.action == "retrieve" else DisputeSerializer

    @extend_schema(methods=["GET"], responses=StatementSerializer(many=True))
    @extend_schema(methods=["POST"], request=StatementInput, responses={201: StatementSerializer})
    @action(detail=True, methods=["get", "post"], parser_classes=[JSONParser, MultiPartParser])
    def statements(self, request, **kwargs):
        dispute = self.get_object()
        if request.method == "POST":
            if not disputes.participant(request.user, dispute.contract) or not request.user.is_profile_complete:
                raise PermissionDenied("Only participants may provide evidence.")
            data = StatementInput(data=request.data)
            data.is_valid(raise_exception=True)
            result = disputes.add_statement(request.user, dispute, **data.validated_data)
            return Response(StatementSerializer(result).data, status=201)
        rows = dispute.statements.prefetch_related("attachments")
        return self.get_paginated_response(StatementSerializer(self.paginate_queryset(rows), many=True).data)

    @extend_schema(responses={(200, "application/octet-stream"): OpenApiTypes.BINARY})
    @action(detail=True, methods=["get"],
            url_path="statements/<uuid:statement_id>/attachments/<uuid:attachment_id>/download")
    def evidence_download(self, request, statement_id, attachment_id, **kwargs):
        statement = get_object_or_404(self.get_object().statements, public_id=statement_id)
        return private_download(get_object_or_404(statement.attachments, public_id=attachment_id))

    @extend_schema(responses={(200, "application/octet-stream"): OpenApiTypes.BINARY})
    @action(detail=True, methods=["get"],
            url_path="submissions/<uuid:submission_id>/attachments/<uuid:attachment_id>/download")
    def disputed_delivery(self, request, submission_id, attachment_id, **kwargs):
        dispute = self.get_object()
        if (not dispute.submission or dispute.submission.public_id != submission_id
                or dispute.submission.milestone_id != dispute.milestone_id
                or dispute.milestone.contract_id != dispute.contract_id):
            raise Http404
        return private_download(get_object_or_404(dispute.submission.attachments, public_id=attachment_id))

    @extend_schema(request=None, responses=DisputeSerializer)
    @action(detail=True, methods=["post"], url_path="start-review")
    def start_review(self, request, **kwargs):
        dispute = self.get_object()
        disputes.require_moderator(request.user, dispute.contract)
        return Response(DisputeSerializer(disputes.start_review(request.user, dispute)).data)

    @extend_schema(request=ResolutionInput, responses=DisputeSerializer)
    @action(detail=True, methods=["post"])
    def resolve(self, request, **kwargs):
        dispute = self.get_object()
        disputes.require_moderator(request.user, dispute.contract)
        data = ResolutionInput(data=request.data)
        data.is_valid(raise_exception=True)
        result = disputes.resolve_dispute(request.user, dispute, **data.validated_data)
        return Response(DisputeSerializer(result).data)
