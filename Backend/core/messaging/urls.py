from django.urls import path

from . import views


urlpatterns = [
    path("bids/<uuid:bid_id>/conversation/", views.BidConversation.as_view(), name="bid-conversation"),
    path("conversations/", views.ConversationList.as_view(), name="conversation-list"),
    path("conversations/<uuid:conversation_id>/", views.ConversationDetail.as_view(), name="conversation-detail"),
    path("conversations/<uuid:conversation_id>/messages/", views.MessageHistory.as_view(), name="message-history"),
    path("conversations/<uuid:conversation_id>/read/", views.ConversationRead.as_view(), name="conversation-read"),
    path("messaging/unread/", views.UnreadCounts.as_view(), name="messaging-unread"),
]
