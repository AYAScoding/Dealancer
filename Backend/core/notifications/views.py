from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.cache import add_never_cache_headers
from drf_spectacular.utils import extend_schema
from rest_framework.generics import ListAPIView
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.serializers import BooleanField
from rest_framework.exceptions import ValidationError
from rest_framework.views import APIView

from .models import Notification
from .serializers import NotificationCount, NotificationSerializer


class RecipientView(APIView):
    permission_classes = [IsAuthenticated]

    def recipient_rows(self):
        if not self.request.user.is_authenticated:
            return Notification.objects.none()
        return Notification.objects.filter(recipient=self.request.user)

    def history(self):
        return self.recipient_rows().select_related(
            "bid", "contract", "negotiation", "milestone", "cancellation_request", "dispute",
        )

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        add_never_cache_headers(response)
        return response


class NotificationPagination(PageNumberPagination):
    page_size = 20


class NotificationHistory(ListAPIView, RecipientView):
    serializer_class = NotificationSerializer
    pagination_class = NotificationPagination
    filter_backends = ()

    def get_queryset(self):
        rows = self.history()
        unread = self.request.query_params.get("unread")
        if unread is None:
            return rows
        try:
            unread = BooleanField().run_validation(unread)
        except ValidationError as error:
            raise ValidationError({"unread": error.detail}) from error
        return rows.filter(read_at__isnull=True) if unread else rows


class UnreadCount(RecipientView):
    @extend_schema(responses=NotificationCount)
    def get(self, request):
        return Response({"unread_count": self.recipient_rows().filter(read_at__isnull=True).count()})


class MarkRead(RecipientView):
    @extend_schema(request=None, responses=NotificationSerializer)
    def post(self, request, notification_id):
        rows = self.recipient_rows().filter(public_id=notification_id)
        # One conditional UPDATE keeps the first acknowledgement timestamp on concurrent retries.
        rows.filter(read_at__isnull=True).update(read_at=timezone.now())
        item = get_object_or_404(self.history(), public_id=notification_id)
        return Response(NotificationSerializer(item).data)
