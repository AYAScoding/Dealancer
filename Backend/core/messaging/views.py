from django.db.models import Case, Count, Exists, F, OuterRef, Q, Subquery, Sum, Value, When
from django.db.models.functions import Coalesce, Concat, Substr
from django.shortcuts import get_object_or_404
from django.utils.cache import add_never_cache_headers
from drf_spectacular.utils import extend_schema
from rest_framework import status
from rest_framework.generics import ListAPIView
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.utils.urls import replace_query_param
from rest_framework.views import APIView

from . import services
from .models import Conversation, Message
from .serializers import (
    ConversationSerializer, HistoryQuery, HistoryResult, InitiationResult, MessageInput, MessageSerializer,
    ReadInput, ReadResult, SearchQuery, UnreadResult,
)


def scoped_conversations(user):
    return Conversation.objects.filter(bid__in=services.participant_bids(user))


def with_unread_counts(queryset, user):
    owner = Q(bid__job__client_id=user.pk)
    queryset = queryset.alias(
        read_sequence=Case(When(owner, then=F("client_read_sequence")), default=F("freelancer_read_sequence")),
        counterpart_id=Case(When(owner, then=F("bid__freelancer_id")), default=F("bid__job__client_id")),
    )
    unread = (Message.objects.filter(conversation_id=OuterRef("pk"), sender_id=OuterRef("counterpart_id"),
                                    sequence__gt=OuterRef("read_sequence"))
              .values("conversation_id").annotate(total=Count("pk")).values("total"))
    return queryset.annotate(unread_count=Coalesce(Subquery(unread), 0))


def inbox(user):
    latest = Message.objects.filter(conversation_id=OuterRef("pk"), sequence=OuterRef("last_sequence"))
    return (with_unread_counts(scoped_conversations(user), user)
            .select_related("bid__job__client__client_profile", "bid__freelancer__freelancer_profile",
                            "bid__job__contract")
            .annotate(latest_id=Subquery(latest.values("public_id")),
                      latest_sender=Subquery(latest.values("sender_id")),
                      latest_body=Subquery(latest.annotate(preview=Substr("body", 1, 160)).values("preview")))
            .order_by("-last_message_at", "-id"))


class PrivateMessagingView(APIView):
    permission_classes = [IsAuthenticated, services.CanUseMessaging]

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        add_never_cache_headers(response)
        return response


class InboxPagination(PageNumberPagination):
    page_size = 20


class ConversationList(ListAPIView, PrivateMessagingView):
    serializer_class = ConversationSerializer
    pagination_class = InboxPagination
    filter_backends = ()

    @extend_schema(parameters=[SearchQuery])
    def get(self, request, *args, **kwargs):
        return super().get(request, *args, **kwargs)

    def get_queryset(self):
        request = self.request
        query = SearchQuery(data=request.query_params)
        query.is_valid(raise_exception=True)
        rows = inbox(request.user)
        term = query.validated_data.get("q")
        if term is None:
            return rows
        counterpart_name = Case(
            When(bid__job__client_id=request.user.pk,
                 then=Concat("bid__freelancer__first_name", Value(" "), "bid__freelancer__last_name")),
            default=Concat("bid__job__client__first_name", Value(" "), "bid__job__client__last_name"),
        )
        body_match = Message.objects.filter(conversation_id=OuterRef("pk"), body__icontains=term)
        return rows.alias(counterpart_name=counterpart_name).filter(
            Q(bid__job__title__icontains=term) | Q(counterpart_name__icontains=term) | Exists(body_match)
        )


class BidConversation(PrivateMessagingView):
    @extend_schema(responses=ConversationSerializer)
    def get(self, request, bid_id):
        conversation = get_object_or_404(inbox(request.user), bid__public_id=bid_id)
        return Response(ConversationSerializer(conversation, context={"request": request}).data)

    @extend_schema(request=MessageInput, responses={200: InitiationResult, 201: InitiationResult})
    def post(self, request, bid_id):
        bid = get_object_or_404(services.participant_bids(request.user), public_id=bid_id)
        data = MessageInput(data=request.data)
        data.is_valid(raise_exception=True)
        conversation, message, created = services.post_message(request.user, bid, **data.validated_data)
        conversation = get_object_or_404(inbox(request.user), pk=conversation.pk)
        result = InitiationResult({"conversation": conversation, "message": message}, context={"request": request})
        return Response(result.data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class ConversationDetail(PrivateMessagingView):
    @extend_schema(responses=ConversationSerializer)
    def get(self, request, conversation_id):
        conversation = get_object_or_404(inbox(request.user), public_id=conversation_id)
        return Response(ConversationSerializer(conversation, context={"request": request}).data)


class MessageHistory(PrivateMessagingView):
    page_size = 50

    @extend_schema(parameters=[HistoryQuery], responses=HistoryResult)
    def get(self, request, conversation_id):
        conversation = get_object_or_404(scoped_conversations(request.user), public_id=conversation_id)
        query = HistoryQuery(data=request.query_params)
        query.is_valid(raise_exception=True)
        options = query.validated_data
        rows = conversation.messages.select_related("conversation")
        forward = "after" in options
        direction = "after" if forward else "before"
        if direction in options:
            anchor = get_object_or_404(rows, public_id=options[direction])
            rows = rows.filter(sequence__gt=anchor.sequence) if forward else rows.filter(sequence__lt=anchor.sequence)
        if "q" in options:
            rows = rows.filter(body__icontains=options["q"])
        page = list(rows.order_by("sequence" if forward else "-sequence")[:self.page_size + 1])
        next_url = None
        if len(page) > self.page_size:
            page.pop()
            next_url = replace_query_param(request.build_absolute_uri(), direction, str(page[-1].public_id))
        if not forward:
            page.reverse()
        return Response({"next": next_url, "results": MessageSerializer(
            page, many=True, context={"request": request},
        ).data})

    @extend_schema(request=MessageInput, responses={200: MessageSerializer, 201: MessageSerializer})
    def post(self, request, conversation_id):
        conversation = get_object_or_404(scoped_conversations(request.user).select_related("bid"),
                                        public_id=conversation_id)
        data = MessageInput(data=request.data)
        data.is_valid(raise_exception=True)
        _, message, created = services.post_message(
            request.user, conversation.bid, conversation_id=conversation_id, **data.validated_data,
        )
        return Response(MessageSerializer(message, context={"request": request}).data,
                        status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class ConversationRead(PrivateMessagingView):
    @extend_schema(request=ReadInput, responses=ReadResult)
    def post(self, request, conversation_id):
        conversation = get_object_or_404(scoped_conversations(request.user), public_id=conversation_id)
        data = ReadInput(data=request.data)
        data.is_valid(raise_exception=True)
        target, unread = services.acknowledge(request.user, conversation, **data.validated_data)
        return Response({"through_message_id": str(target.public_id), "unread_count": unread})


class UnreadCounts(PrivateMessagingView):
    @extend_schema(responses=UnreadResult)
    def get(self, request):
        return Response(with_unread_counts(scoped_conversations(request.user), request.user).aggregate(
            unread_messages=Sum("unread_count", default=0),
            unread_conversations=Count("pk", filter=Q(unread_count__gt=0)),
        ))
