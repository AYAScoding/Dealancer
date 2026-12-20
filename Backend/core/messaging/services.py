from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission

from jobs.models import Bid, Job, Contract
from jobs.services import MarketplaceConflict, lock_job

from .models import Conversation


def eligible_account(user):
    return user.is_authenticated and user.is_active and user.is_verified and user.is_profile_complete


class CanUseMessaging(BasePermission):
    message = "Messaging requires a verified account with a complete profile."

    def has_permission(self, request, view):
        return eligible_account(request.user)


def participant_bids(user):
    return Bid.objects.filter(Q(job__client_id=user.pk) | Q(freelancer_id=user.pk))


def read_cursor(user, conversation, bid):
    return "client_read_sequence" if user.pk == bid.job.client_id else "freelancer_read_sequence"


def matching_contract(bid, contract):
    return (
        contract is not None
        and contract.accepted_bid_id == bid.pk
        and contract.client_id == bid.job.client_id
        and contract.freelancer_id == bid.freelancer_id
    )


def messaging_window(bid, contract):
    if (bid.status == Bid.Status.PENDING and bid.job.status == Job.Status.OPEN
            and contract is None and bid.current_version_id is not None):
        return "proposal"
    if (bid.status == Bid.Status.ACCEPTED and bid.job.status == Job.Status.IN_PROGRESS
            and matching_contract(bid, contract) and contract.status == Contract.Status.ACTIVE):
        return "contract"
    return None


def recheck_account(actor):
    current = get_object_or_404(get_user_model(), pk=actor.pk)
    if not eligible_account(current):
        raise PermissionDenied(CanUseMessaging.message)


class ConversationExists(MarketplaceConflict):
    def __init__(self, conversation):
        super().__init__({
            "detail": "This proposal already has a conversation.",
            "conversation_id": str(conversation.public_id),
        })


@transaction.atomic
def post_message(actor, parent, *, body, client_message_id, conversation_id=None):
    job = lock_job(parent.job_id)
    bid = get_object_or_404(participant_bids(actor), pk=parent.pk, job=job)
    bid.job = job
    recheck_account(actor)
    contract = Contract.objects.filter(job=job).first()
    rows = Conversation.objects.select_for_update().filter(bid=bid)
    initiating = conversation_id is None
    conversation = rows.first() if initiating else get_object_or_404(rows, public_id=conversation_id)

    if conversation is not None:
        existing = conversation.messages.filter(sender=actor, client_message_id=client_message_id).first()
        if existing is not None:
            if existing.body != body:
                raise MarketplaceConflict("This message key was already used with different text.")
            if not initiating or existing.sequence == 1:
                return conversation, existing, False
        if initiating:
            raise ConversationExists(conversation)

    window = messaging_window(bid, contract)
    if window is None:
        raise MarketplaceConflict("This conversation is read-only in the current marketplace state.")
    if initiating and window == "proposal" and actor.pk != job.client_id:
        raise PermissionDenied("Only the job owner can start a conversation before hiring.")

    now = timezone.now()
    if initiating:
        conversation = Conversation.objects.create(bid=bid, last_sequence=1, last_message_at=now)
    else:
        conversation.last_sequence += 1
        conversation.last_message_at = now
        conversation.save(update_fields=["last_sequence", "last_message_at"])
    message = conversation.messages.create(
        sender=actor, sequence=conversation.last_sequence, client_message_id=client_message_id,
        body=body, created_at=now,
    )
    return conversation, message, True


@transaction.atomic
def acknowledge(actor, parent, through_message_id):
    # This path locks only the conversation. It never takes the job lock.
    conversation = get_object_or_404(Conversation.objects.select_for_update(), pk=parent.pk)
    bid = get_object_or_404(participant_bids(actor).select_related("job"), pk=conversation.bid_id)
    recheck_account(actor)
    target = get_object_or_404(conversation.messages, public_id=through_message_id)
    field = read_cursor(actor, conversation, bid)
    if target.sequence > getattr(conversation, field):
        setattr(conversation, field, target.sequence)
        conversation.save(update_fields=[field])
    else:
        target = conversation.messages.get(sequence=getattr(conversation, field))
    counterpart_id = bid.freelancer_id if actor.pk == bid.job.client_id else bid.job.client_id
    unread = conversation.messages.filter(sender_id=counterpart_id, sequence__gt=target.sequence).count()
    return target, unread
