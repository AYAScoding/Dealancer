from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase


class BaselineMigrationTests(TransactionTestCase):
    old = [("jobs", "0005_positive_proposal_duration")]
    final = [("jobs", "0008_pin_and_protect_proposals")]

    def migrate(self, target):
        executor = MigrationExecutor(connection)
        executor.migrate(target)
        return executor.loader.project_state(target + [("users", "0005_customuser_is_2fa_enabled_customuser_totp_secret")]).apps

    def setUp(self):
        super().setUp()
        apps = self.migrate(self.old)
        self.addCleanup(self.migrate, MigrationExecutor(connection).loader.graph.leaf_nodes("jobs"))
        User = apps.get_model("users", "CustomUser")
        owner = User.objects.create(email="owner@example.invalid", role="CLIENT")
        worker = User.objects.create(email="worker@example.invalid", role="FREELANCER")
        job = apps.get_model("jobs", "Job").objects.create(client=owner, status="IN_PROGRESS", budget_min=0, budget_max=10)
        self.bid = apps.get_model("jobs", "Bid").objects.create(job=job, freelancer=worker, status="ACCEPTED",
                                                                proposed_amount=10, estimated_days=2, cover_letter="Work")
        self.contract = apps.get_model("jobs", "Contract").objects.create(job=job, client=owner, freelancer=worker,
                                                                          accepted_bid=self.bid, amount=10)

    def test_existing_hire_preserved(self):
        apps = self.migrate(self.final)
        bid = apps.get_model("jobs", "Bid").objects.get(pk=self.bid.pk)
        contract = apps.get_model("jobs", "Contract").objects.get(pk=self.contract.pk)
        version = bid.current_version
        self.assertTrue(version.imported)
        self.assertEqual(version.number, 1)
        self.assertEqual(version.pk, contract.hired_version_id)
        self.assertEqual(version.proposed_amount, contract.amount)
        self.assertEqual(version.milestones.get().due_day, 2)
        self.assertEqual(bid.updated_at, self.bid.updated_at)
        self.assertEqual(contract.updated_at, self.contract.updated_at)
        self.assertEqual(bid.status, "ACCEPTED")

    def test_inconsistent_amount_aborts_backfill(self):
        self.contract.amount = 9
        self.contract.save()
        try:
            with self.assertRaisesRegex(ValueError, f"Contract {self.contract.pk}"):
                self.migrate(self.final)
        finally:
            self.contract.amount = 10
            self.contract.save()

    def test_public_ids_preserve_business_fields_and_resolved_history(self):
        apps = self.migrate([("jobs", "0009_negotiation_requests")])
        bid = apps.get_model("jobs", "Bid").objects.get(pk=self.bid.pk)
        apps.get_model("jobs", "NegotiationRequest").objects.create(
            bid=bid, target_version_id=bid.current_version_id, client_comment="Reviewed.",
            state="AGREED", response="ACCEPT", responded_at=bid.created_at, resolved_at=bid.created_at,
        )
        apps.get_model("jobs", "Job").objects.create(client_id=self.contract.client_id, budget_min=0, budget_max=10)
        names = ("Job", "Bid", "Contract", "ProposalVersion", "ProposedMilestone", "NegotiationRequest")
        before = {name: list(apps.get_model("jobs", name).objects.order_by("pk").values()) for name in names}
        apps = self.migrate([("jobs", "0010_marketplace_public_ids")])
        for name in names:
            rows = list(apps.get_model("jobs", name).objects.order_by("pk").values())
            ids = [row.pop("public_id") for row in rows]
            self.assertTrue(all(identifier.version == 4 for identifier in ids))
            self.assertEqual(len(ids), len(set(ids)))
            self.assertEqual(rows, before[name])
