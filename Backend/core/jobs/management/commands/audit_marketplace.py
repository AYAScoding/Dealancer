from itertools import groupby
from operator import attrgetter

from django.core.management.base import BaseCommand
from django.db.models import Func, TextField

from jobs.models import Bid, Contract, Job, NegotiationRequest


class Command(BaseCommand):
    help = "Report historical marketplace inconsistencies using a single read-only snapshot."

    def handle(self, *args, **options):
        # A left join includes jobs without bids or contracts. PostgreSQL gives
        # this single SELECT one consistent snapshot even while hiring continues.
        rows = Job.objects.annotate(milestone_issue=Func(
            "contract__pk", function="contracts_milestone_issue", output_field=TextField(),
        ), delivery_issue=Func(
            "contract__pk", function="contracts_delivery_issue", output_field=TextField(),
        ), cancellation_issue=Func(
            "contract__pk", function="contracts_cancellation_issue", output_field=TextField(),
        ), dispute_issue=Func(
            "contract__pk", function="contracts_dispute_issue", output_field=TextField(),
        )).order_by("pk", "bids__pk", "-bids__negotiations__pk").values_list(
            "pk", "public_id", "bids__public_id", "contract__public_id", "status", "client_id", "client__role",
            "bids__pk", "bids__status", "bids__current_version__estimated_days", "bids__current_version__bid_id", "bids__freelancer__role",
            "bids__current_version_id", "bids__negotiations__public_id", "bids__negotiations__state",
            "bids__negotiations__target_version_id", "bids__negotiations__target_version__bid_id",
            "bids__negotiations__response_version_id", "bids__negotiations__response_version__bid_id",
            "bids__negotiations__response", "bids__negotiations__responded_at", "contract__hired_version_id",
            "contract__pk", "contract__status", "contract__client_id", "contract__freelancer_id",
            "contract__amount", "contract__accepted_bid_id", "contract__accepted_bid__job_id",
            "contract__accepted_bid__status", "contract__accepted_bid__freelancer_id",
            "contract__hired_version__proposed_amount", "contract__hired_version__bid_id",
            "milestone_issue", "delivery_issue", "cancellation_issue", "dispute_issue", named=True,
        ).iterator(chunk_size=1000)
        findings = 0

        def report(kind, pk, issue):
            nonlocal findings
            findings += 1
            self.stdout.write(f"{kind} {pk}: {issue}")

        expected = {Contract.Status.ACTIVE: Job.Status.IN_PROGRESS,
                    Contract.Status.COMPLETED: Job.Status.COMPLETED,
                    Contract.Status.CANCELLED: Job.Status.CANCELLED}
        valid_responses = {
            "AWAITING_FREELANCER": ("",), "AWAITING_CLIENT": ("COUNTER",),
            "AGREED": ("ACCEPT", "COUNTER"), "DECLINED": ("DECLINE", "COUNTER"),
            "SUPERSEDED": ("COUNTER",), "CLOSED": ("", "COUNTER"),
        }
        scanned = 0
        for job_id, group in groupby(rows, attrgetter("pk")):
            scanned += 1
            accepted = 0
            last_bid = None
            for row in group:
                if row.bids__pk is None:
                    continue
                round_id = row.bids__negotiations__public_id
                if round_id:
                    state = row.bids__negotiations__state
                    target = row.bids__negotiations__target_version_id
                    counter = row.bids__negotiations__response_version_id
                    response = row.bids__negotiations__response
                    if row.bids__negotiations__target_version__bid_id != row.bids__pk or (
                        counter and row.bids__negotiations__response_version__bid_id != row.bids__pk
                    ):
                        report("negotiation", round_id, "version belongs to another bid")
                    if (response == "COUNTER") != bool(counter) or bool(response) != bool(row.bids__negotiations__responded_at):
                        report("negotiation", round_id, "inconsistent response evidence")
                    if response not in valid_responses.get(state, ()):
                        report("negotiation", round_id, "response and state disagree")
                    if state in NegotiationRequest.unresolved and (
                        row.bids__status != Bid.Status.PENDING or row.status != Job.Status.OPEN
                        or (counter or target) != row.bids__current_version_id or last_bid == row.bids__pk
                    ):
                        report("negotiation", round_id, "unresolved round on stale or closed proposal")
                    if row.contract__accepted_bid_id == row.bids__pk and last_bid != row.bids__pk and (
                        state != NegotiationRequest.State.AGREED or (counter or target) != row.contract__hired_version_id
                    ):
                        report("negotiation", round_id, "contract lacks matching latest agreement")
                if last_bid == row.bids__pk:
                    continue
                last_bid = row.bids__pk
                if row.bids__status == Bid.Status.ACCEPTED:
                    accepted += 1
                    if row.bids__pk != row.contract__accepted_bid_id:
                        report("bid", row.bids__public_id, "accepted bid has no matching contract")
                if row.bids__status not in Bid.Status.values:
                    report("bid", row.bids__public_id, "unknown bid status")
                if row.bids__freelancer__role != "FREELANCER":
                    report("bid", row.bids__public_id, "bid owner has incorrect role")
                if row.bids__current_version__bid_id != row.bids__pk:
                    report("bid", row.bids__public_id, "missing or mismatched current proposal")
                elif row.bids__current_version__estimated_days < 1:
                    report("bid", row.bids__public_id, "nonpositive proposal duration")
                if row.contract__pk and row.bids__status == Bid.Status.PENDING:
                    report("bid", row.bids__public_id, "pending bid on hired job")
            if accepted > 1:
                report("job", row.public_id, "multiple accepted bids")
            if row.client__role != "CLIENT":
                report("job", row.public_id, "job owner has incorrect role")
            if row.status not in Job.Status.values:
                report("job", row.public_id, "unknown job status")
            contract = row.contract__public_id
            if contract is None:
                if accepted or row.status in (Job.Status.IN_PROGRESS, Job.Status.COMPLETED):
                    report("job", row.public_id, "missing contract")
                continue
            if row.delivery_issue:
                report("contract", contract, row.delivery_issue)
            if row.cancellation_issue:
                report("contract", contract, row.cancellation_issue)
            if row.dispute_issue:
                report("contract", contract, row.dispute_issue)
            if row.milestone_issue:
                report("contract", contract, row.milestone_issue)
            if expected.get(row.contract__status) != row.status:
                report("contract", contract, "job and contract statuses disagree")
            if row.contract__accepted_bid__job_id != job_id:
                report("contract", contract, "linked bid belongs to another job")
            if row.contract__accepted_bid__status != Bid.Status.ACCEPTED:
                report("contract", contract, "linked bid is not accepted")
            if row.contract__client_id != row.client_id:
                report("contract", contract, "client mismatch")
            if row.contract__freelancer_id != row.contract__accepted_bid__freelancer_id:
                report("contract", contract, "freelancer mismatch")
            if row.contract__hired_version__bid_id != row.contract__accepted_bid_id:
                report("contract", contract, "pinned proposal belongs to another bid")
            if row.contract__amount != row.contract__hired_version__proposed_amount:
                report("contract", contract, "amount mismatch")
        self.stdout.write(f"Scanned {scanned} jobs. Findings: {findings}.")
