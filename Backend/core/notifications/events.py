"""Explicit marketplace event writes. Call from the transaction that records the outcome."""

from django.conf import settings
from django.db import connection
from django.utils import timezone

from .models import EmailOutbox, Event, Notification


CRITICAL = {
    Event.HIRED, Event.PROPOSAL_REJECTED_BY_HIRE, Event.CONTRACT_COMPLETED, Event.CONTRACT_CANCELLED,
    Event.CANCELLATION_REQUESTED, Event.DISPUTE_OPENED, Event.DISPUTE_RESOLVED,
}


def other_participant(contract, actor):
    return contract.freelancer if actor.pk == contract.client_id else contract.client


def record(event, key, bid, recipients, *, contract=None, negotiation=None, milestone=None,
           cancellation_request=None, dispute=None, dispute_closed_contract=False):
    if not connection.in_atomic_block:
        raise RuntimeError("Record marketplace notifications inside the business transaction.")
    event = Event(event)
    targets = dict(bid=bid, contract=contract, negotiation=negotiation, milestone=milestone,
                   cancellation_request=cancellation_request, dispute=dispute)
    if (contract and (contract.accepted_bid_id != bid.pk or contract.job_id != bid.job_id)
            or negotiation and negotiation.bid_id != bid.pk
            or any(item and (not contract or item.contract_id != contract.pk)
                   for item in (milestone, cancellation_request, dispute))):
        raise ValueError("Notification targets must belong to the same marketplace record.")
    participant_ids = {bid.job.client_id, bid.freelancer_id}
    title = event.label
    if event == Event.CONTRACT_CANCELLED and cancellation_request:
        title = "Cancellation approved and contract cancelled"
    if dispute_closed_contract and event in {Event.CONTRACT_COMPLETED, Event.CONTRACT_CANCELLED}:
        title = f"Dispute resolved and {title.lower()}"
    for recipient in recipients:
        if recipient.pk not in participant_ids:
            raise ValueError("A notification recipient must be a marketplace participant.")
        notification, created = Notification.objects.get_or_create(
            recipient=recipient, event_key=key,
            defaults=dict(event_type=event, title=title, summary=f"{title} for {bid.job.title}.", **targets),
        )
        if not created:
            if notification.event_type != event or any(
                getattr(notification, field + "_id") != (target.pk if target is not None else None)
                for field, target in targets.items()
            ):
                raise ValueError("A notification event key was reused for a different outcome.")
            continue
        if event in CRITICAL and not (event == Event.DISPUTE_RESOLVED and dispute_closed_contract):
            EmailOutbox.objects.create(notification=notification, to_email=recipient.email,
                                       from_email=settings.DEFAULT_FROM_EMAIL, subject=title,
                                       body=f"{title}. Sign in to Dealancer to view the marketplace update.",
                                       next_attempt_at=timezone.now())


def record_contract(event, key, contract, recipients=None, **targets):
    record(event, key, contract.accepted_bid,
           (contract.client, contract.freelancer) if recipients is None else recipients,
           contract=contract, **targets)
