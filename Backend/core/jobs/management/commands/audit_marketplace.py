from itertools import groupby
from operator import attrgetter

from django.core.management.base import BaseCommand

from jobs.models import Bid, Contract, Job


class Command(BaseCommand):
    help = "Report historical marketplace inconsistencies using a single read-only snapshot."

    def handle(self, *args, **options):
        # A left join includes jobs without bids or contracts. PostgreSQL gives
        # this single SELECT one consistent snapshot even while hiring continues.
        rows = Job.objects.order_by("pk", "bids__pk").values_list(
            "pk", "status", "client_id", "client__role",
            "bids__pk", "bids__status", "bids__current_version__estimated_days", "bids__current_version__bid_id", "bids__freelancer__role",
            "contract__pk", "contract__status", "contract__client_id", "contract__freelancer_id",
            "contract__amount", "contract__accepted_bid_id", "contract__accepted_bid__job_id",
            "contract__accepted_bid__status", "contract__accepted_bid__freelancer_id",
            "contract__hired_version__proposed_amount", "contract__hired_version__bid_id", named=True,
        ).iterator(chunk_size=1000)
        findings = 0

        def report(kind, pk, issue):
            nonlocal findings
            findings += 1
            self.stdout.write(f"{kind} {pk}: {issue}")

        expected = {Contract.Status.ACTIVE: Job.Status.IN_PROGRESS,
                    Contract.Status.COMPLETED: Job.Status.COMPLETED,
                    Contract.Status.CANCELLED: Job.Status.CANCELLED}
        scanned = 0
        for job_id, group in groupby(rows, attrgetter("pk")):
            scanned += 1
            accepted = 0
            for row in group:
                if row.bids__pk is None:
                    continue
                if row.bids__status == Bid.Status.ACCEPTED:
                    accepted += 1
                    if row.bids__pk != row.contract__accepted_bid_id:
                        report("bid", row.bids__pk, "accepted bid has no matching contract")
                if row.bids__status not in Bid.Status.values:
                    report("bid", row.bids__pk, "unknown bid status")
                if row.bids__freelancer__role != "FREELANCER":
                    report("bid", row.bids__pk, "bid owner has incorrect role")
                if row.bids__current_version__bid_id != row.bids__pk:
                    report("bid", row.bids__pk, "missing or mismatched current proposal")
                elif row.bids__current_version__estimated_days < 1:
                    report("bid", row.bids__pk, "nonpositive proposal duration")
                if row.contract__pk and row.bids__status == Bid.Status.PENDING:
                    report("bid", row.bids__pk, "pending bid on hired job")
            if accepted > 1:
                report("job", job_id, "multiple accepted bids")
            if row.client__role != "CLIENT":
                report("job", job_id, "job owner has incorrect role")
            if row.status not in Job.Status.values:
                report("job", job_id, "unknown job status")
            contract = row.contract__pk
            if contract is None:
                if accepted or row.status in (Job.Status.IN_PROGRESS, Job.Status.COMPLETED):
                    report("job", job_id, "missing contract")
                continue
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
