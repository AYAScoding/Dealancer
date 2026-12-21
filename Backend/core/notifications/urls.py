from django.urls import path

from . import views


urlpatterns = [
    path("notifications/", views.NotificationHistory.as_view(), name="notification-history"),
    path("notifications/unread/", views.UnreadCount.as_view(), name="notification-unread"),
    path("notifications/<uuid:notification_id>/read/", views.MarkRead.as_view(), name="notification-read"),
]
