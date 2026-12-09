from rest_framework.exceptions import ValidationError

from .models import Job, ProposalVersion, ProposedMilestone


def publish_terms(bid, changes, milestones):
    """Caller holds the job lock within the bid creation or edit transaction."""
    previous = bid.current_version
    terms = {key: changes.get(key, getattr(previous or bid, key))
             for key in ("cover_letter", "proposed_amount", "estimated_days")}
    budget_type = previous.budget_type if previous else bid.job.budget_type
    fixed = budget_type == Job.BudgetType.FIXED
    if milestones is None:
        if previous:
            milestones = list(previous.milestones.values("scope", "due_day", "amount"))
        if not previous or len(milestones) == 1:
            scope = terms["cover_letter"]
            if previous and milestones[0]["scope"] != previous.cover_letter:
                scope = milestones[0]["scope"]
            milestones = [{"scope": scope, "due_day": terms["estimated_days"],
                           "amount": terms["proposed_amount"] if fixed else None}]

    last_day = 0
    total = 0
    for item in milestones:
        day = item.get("due_day")
        if not item.get("scope") or day is None or day < 1 or day < last_day or day > terms["estimated_days"]:
            raise ValidationError({"milestones": "Supply scope and ordered due days within the proposal duration."})
        last_day = day
        amount = item.get("amount")
        if fixed != (amount is not None):
            raise ValidationError({"milestones": "Price every fixed milestone and omit prices for hourly milestones."})
        if fixed:
            total += amount
    if not milestones or last_day != terms["estimated_days"]:
        raise ValidationError({"milestones": "The last milestone must end on the final proposal day."})
    if fixed and total != terms["proposed_amount"]:
        raise ValidationError({"milestones": "Milestone amounts must sum to the proposed amount."})

    version = ProposalVersion.objects.create(bid=bid, number=previous.number + 1 if previous else 1,
                                             budget_type=budget_type, **terms)
    ProposedMilestone.objects.bulk_create([
        ProposedMilestone(version=version, position=index, **item) for index, item in enumerate(milestones, 1)
    ])
    bid.current_version = version
    for key, value in terms.items():
        setattr(bid, key, value)
    bid.save(update_fields=["current_version", "updated_at", *terms])
    return bid
