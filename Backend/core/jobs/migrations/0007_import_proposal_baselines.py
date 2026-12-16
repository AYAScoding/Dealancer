from django.db import migrations


def import_baselines(apps, schema_editor):
    db = schema_editor.connection.alias
    Bid = apps.get_model("jobs", "Bid")
    Contract = apps.get_model("jobs", "Contract")
    Version = apps.get_model("jobs", "ProposalVersion")
    Milestone = apps.get_model("jobs", "ProposedMilestone")
    expected = {"ACTIVE": "IN_PROGRESS", "COMPLETED": "COMPLETED", "CANCELLED": "CANCELLED"}
    contracts = Contract.objects.using(db).select_related("accepted_bid__freelancer", "job__client")
    for contract in contracts.iterator():
        bid, job = contract.accepted_bid, contract.job
        if (bid.job_id != job.pk or bid.status != "ACCEPTED" or job.client_id != contract.client_id
                or bid.freelancer_id != contract.freelancer_id or bid.proposed_amount != contract.amount
                or expected.get(contract.status) != job.status or job.client.role != "CLIENT"
                or bid.freelancer.role != "FREELANCER"):
            raise ValueError(f"Contract {contract.pk}: inconsistent legacy hire; review before migration.")

    Job = apps.get_model("jobs", "Job")
    missing = Job.objects.using(db).filter(status__in=["IN_PROGRESS", "COMPLETED"], contract__isnull=True).first()
    if missing:
        raise ValueError(f"Job {missing.pk}: missing contract; review before migration.")

    for bid in Bid.objects.using(db).select_related("job").iterator():
        if bid.status == "ACCEPTED" and not Contract.objects.using(db).filter(accepted_bid=bid).exists():
            raise ValueError(f"Bid {bid.pk}: accepted without a matching contract.")
        version = Version.objects.using(db).create(
            bid_id=bid.pk, number=1, imported=True, budget_type=bid.job.budget_type,
            cover_letter=bid.cover_letter, proposed_amount=bid.proposed_amount, estimated_days=bid.estimated_days,
        )
        Milestone.objects.using(db).create(version=version, position=1, scope=bid.cover_letter,
                                           due_day=bid.estimated_days,
                                           amount=bid.proposed_amount if version.budget_type == "FIXED" else None)
        Bid.objects.using(db).filter(pk=bid.pk).update(current_version_id=version.pk)
        Contract.objects.using(db).filter(accepted_bid_id=bid.pk).update(hired_version_id=version.pk)


class Migration(migrations.Migration):
    dependencies = [("jobs", "0006_proposal_snapshots")]
    operations = [migrations.RunPython(import_baselines, migrations.RunPython.noop)]
