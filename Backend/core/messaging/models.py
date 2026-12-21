from django.conf import settings
from django.db import models
from django.db.models import F, Q

from jobs.models import Bid, PublicResource


MESSAGE_LIMIT = 5000


class Conversation(PublicResource):
    bid = models.OneToOneField(Bid, on_delete=models.PROTECT, related_name="conversation")
    created_at = models.DateTimeField(auto_now_add=True)
    last_message_at = models.DateTimeField()
    last_sequence = models.PositiveBigIntegerField()
    client_read_sequence = models.PositiveBigIntegerField(default=0)
    freelancer_read_sequence = models.PositiveBigIntegerField(default=0)

    class Meta:
        indexes = [models.Index(fields=["-last_message_at", "-id"], name="messaging_inbox_order")]
        constraints = [
            models.CheckConstraint(
                condition=Q(last_sequence__gte=1, client_read_sequence__gte=0, freelancer_read_sequence__gte=0,
                            client_read_sequence__lte=F("last_sequence"),
                            freelancer_read_sequence__lte=F("last_sequence")),
                name="messaging_valid_read_cursors",
            ),
        ]


class Message(PublicResource):
    conversation = models.ForeignKey(Conversation, on_delete=models.PROTECT, related_name="messages")
    sender = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+")
    sequence = models.PositiveBigIntegerField()
    client_message_id = models.UUIDField()
    body = models.CharField(max_length=MESSAGE_LIMIT)
    created_at = models.DateTimeField()

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["conversation", "sequence"], name="messaging_unique_sequence"),
            models.UniqueConstraint(fields=["conversation", "sender", "client_message_id"],
                                    name="messaging_unique_send_key"),
            models.CheckConstraint(condition=Q(sequence__gte=1), name="messaging_positive_sequence"),
            models.CheckConstraint(condition=Q(body__regex=r"\S"), name="messaging_nonblank_body"),
        ]
