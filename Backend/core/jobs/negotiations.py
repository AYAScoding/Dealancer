"""Negotiation transitions. Every writer serializes on the parent job before reading terms."""
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError

from notifications.events import Event, record

from .models import Bid, Job, NegotiationRequest
from .proposals import publish_terms
from .services import MarketplaceConflict, lock_job

State = NegotiationRequest.State
Response = NegotiationRequest.Response


def locked_bid(actor, job_id, bid_id, role, version_id):
    job = lock_job(job_id)
    bid = get_object_or_404(Bid.objects.select_related("current_version"), job=job, pk=bid_id)
    participant = job.client_id if role == "CLIENT" else bid.freelancer_id
    if actor.role != role or actor.pk != participant:
        raise PermissionDenied("This action belongs to the other negotiation participant.")
    if job.status != Job.Status.OPEN or bid.status != Bid.Status.PENDING:
        raise MarketplaceConflict("Negotiation requires an open job and a pending bid.")
    if (not bid.current_version or bid.current_version.public_id != version_id
            or bid.current_version.bid_id != bid.pk):
        raise MarketplaceConflict("Review the current proposal version.")
    return bid


def latest_round(bid, round_id, state):
    negotiation = bid.negotiations.order_by("-pk").first()
    if not negotiation or negotiation.public_id != round_id:
        get_object_or_404(bid.negotiations.only("pk"), public_id=round_id)
        raise MarketplaceConflict("This negotiation has changed. Refresh its history.")
    if negotiation.state != state:
        raise MarketplaceConflict("This negotiation has changed. Refresh its history.")
    return negotiation


@transaction.atomic
def request_conditions(actor, job_id, bid_id, proposal_version_id, comment, previous_round_id=None):
    bid = locked_bid(actor, job_id, bid_id, "CLIENT", proposal_version_id)
    previous = bid.negotiations.order_by("-pk").first()
    if previous_round_id != (previous.public_id if previous else None) or (previous and previous.state in NegotiationRequest.unresolved):
        raise MarketplaceConflict("Review the latest round before opening another request.")
    return new_round(bid, comment)


def new_round(bid, comment):
    negotiation = bid.negotiations.create(target_version=bid.current_version, client_comment=comment)
    record(Event.NEGOTIATION_REQUESTED, f"round:{negotiation.public_id}:requested", bid,
           (bid.freelancer,), negotiation=negotiation)
    return negotiation


@transaction.atomic
def respond(actor, job_id, bid_id, round_id, proposal_version_id, decision, comment="", terms=None):
    bid = locked_bid(actor, job_id, bid_id, "FREELANCER", proposal_version_id)
    negotiation = latest_round(bid, round_id, State.AWAITING_FREELANCER)
    if negotiation.target_version_id != bid.current_version_id:
        raise MarketplaceConflict("The requested proposal is no longer current.")

    now = timezone.now()
    if decision == Response.COUNTER:
        current = bid.current_version
        same_terms = all(terms[key] == getattr(current, key) for key in ("cover_letter", "proposed_amount", "estimated_days"))
        proposed_plan = [(item["scope"], item["due_day"], item.get("amount")) for item in terms["milestones"]]
        if same_terms and proposed_plan == list(current.milestones.values_list("scope", "due_day", "amount")):
            raise ValidationError({"terms": "Change the structured proposal to counter, or accept its existing terms."})
        publish_terms(bid, terms, terms["milestones"])
        negotiation.response_version = bid.current_version
        negotiation.state = State.AWAITING_CLIENT
    elif decision in (Response.ACCEPT, Response.DECLINE):
        negotiation.state = State.AGREED if decision == Response.ACCEPT else State.DECLINED
        negotiation.resolved_at = now
    else:
        raise MarketplaceConflict("Unknown freelancer response.")
    negotiation.response = decision
    negotiation.response_comment = comment
    negotiation.responded_at = now
    negotiation.save(update_fields=["response", "response_version", "response_comment", "responded_at", "state", "resolved_at"])
    event = {Response.COUNTER: Event.NEGOTIATION_COUNTERED, Response.ACCEPT: Event.NEGOTIATION_ACCEPTED,
             Response.DECLINE: Event.NEGOTIATION_DECLINED}[decision]
    record(event, f"round:{negotiation.public_id}:responded", bid, (bid.job.client,), negotiation=negotiation)
    return negotiation


@transaction.atomic
def review_counter(actor, job_id, bid_id, round_id, proposal_version_id, decision, comment=""):
    bid = locked_bid(actor, job_id, bid_id, "CLIENT", proposal_version_id)
    negotiation = latest_round(bid, round_id, State.AWAITING_CLIENT)
    if negotiation.response_version_id != bid.current_version_id:
        raise MarketplaceConflict("The counteroffer is no longer current.")
    negotiation.state = {"AGREE": State.AGREED, "DECLINE": State.DECLINED, "REQUEST_CHANGES": State.SUPERSEDED}[decision]
    negotiation.resolved_at = timezone.now()
    negotiation.save(update_fields=["state", "resolved_at"])
    if decision == "REQUEST_CHANGES":
        return new_round(bid, comment)
    event = Event.COUNTEROFFER_AGREED if decision == "AGREE" else Event.COUNTEROFFER_DECLINED
    record(event, f"round:{negotiation.public_id}:reviewed", bid, (bid.freelancer,), negotiation=negotiation)
    return negotiation
