from datetime import timedelta
from decimal import Decimal

from jobs.models import Job
from .models import ContractMilestone


class InvalidMilestonePlan(ValueError):
    pass


def create_execution_milestones(contract):
    """The hiring transaction owns the job lock and has already verified the pin."""
    version = contract.hired_version
    if version.created_at > contract.created_at:
        raise InvalidMilestonePlan("The pinned proposal is dated after the contract start.")
    if version.budget_type not in Job.BudgetType.values or version.budget_type != contract.job.budget_type:
        raise InvalidMilestonePlan("The pinned proposal has a different budget type from its job.")
    fixed = version.budget_type == Job.BudgetType.FIXED
    rows = []
    total = Decimal("0")
    previous_day = 0
    for position, source in enumerate(version.milestones.all(), 1):
        if (source.position != position or not source.scope.strip()
                or not max(1, previous_day) <= source.due_day <= version.estimated_days
                or fixed != (source.amount is not None)):
            raise InvalidMilestonePlan("The pinned proposal contains inconsistent milestone terms.")
        if fixed:
            total += source.amount
        try:
            deadline = contract.created_at + timedelta(days=source.due_day)
        except OverflowError as error:
            raise InvalidMilestonePlan("The agreed deadline is outside the supported date range.") from error
        rows.append(ContractMilestone(contract=contract, source=source, position=position,
                                      title=source.scope, scope=source.scope, amount=source.amount,
                                      deadline=deadline))
        previous_day = source.due_day
    if not rows or previous_day != version.estimated_days or (fixed and total != contract.amount):
        raise InvalidMilestonePlan("The pinned milestone plan does not match the contract.")
    ContractMilestone.objects.bulk_create(rows)
