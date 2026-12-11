from datetime import timedelta

from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase
from django.utils import timezone


class ExecutionMigrationTests(TransactionTestCase):
    target = [("contracts", "0001_initial")]

    def migrate(self, targets):
        MigrationExecutor(connection).migrate(targets)

    def setUp(self):
        super().setUp()
        self.migrate([("contracts", None)])
        executor = MigrationExecutor(connection)
        self.apps = executor.loader.project_state([
            ("jobs", "0010_marketplace_public_ids"), ("users", "0005_customuser_is_2fa_enabled_customuser_totp_secret"),
        ]).apps
        self.addCleanup(self.migrate, executor.loader.graph.leaf_nodes("contracts"))
        User = self.apps.get_model("users", "CustomUser")
        self.owner = User.objects.create(email="owner@example.invalid", role="CLIENT")
        self.freelancer = User.objects.create(email="freelancer@example.invalid", role="FREELANCER")

    def historical_hire(self, status, imported=False):
        def model(name):
            return self.apps.get_model("jobs", name)

        job = model("Job").objects.create(client_id=self.owner.pk, budget_min=1, budget_max=10,
                                          status="IN_PROGRESS" if status == "ACTIVE" else status)
        bid = model("Bid").objects.create(job=job, freelancer_id=self.freelancer.pk, status="ACCEPTED",
                                          proposed_amount=10, estimated_days=2, cover_letter="Delivery")
        version = model("ProposalVersion").objects.create(bid=bid, number=1, budget_type="FIXED",
                         imported=imported, cover_letter="Delivery", proposed_amount=10, estimated_days=2)
        model("ProposedMilestone").objects.create(version=version, scope="Delivery", amount=10, position=1, due_day=2)
        model("Bid").objects.filter(pk=bid.pk).update(current_version=version)
        contract = model("Contract").objects.create(client_id=self.owner.pk, freelancer_id=self.freelancer.pk,
                                             accepted_bid=bid, job=job, hired_version=version, amount=10, status=status)
        if imported:
            model("Contract").objects.filter(pk=contract.pk).update(created_at=version.created_at - timedelta(days=5))
            contract.refresh_from_db()
        return contract

    def test_imported_and_published_contracts_preserve_outcomes_and_dates(self):
        active = self.historical_hire("ACTIVE")
        completed = self.historical_hire("COMPLETED", imported=True)
        cancelled = self.historical_hire("CANCELLED")
        before = list(type(active).objects.order_by("pk").values())
        self.migrate(self.target)
        from .models import ContractMilestone
        rows = {r.contract_id: r for r in ContractMilestone.objects.all()}
        self.assertEqual(len(rows), 3)
        self.assertIsNone(rows[completed.pk].deadline)
        self.assertEqual(rows[completed.pk].status, "CLOSED_WITH_CONTRACT")
        self.assertEqual(rows[active.pk].deadline, active.created_at + timedelta(days=2))
        self.assertEqual(rows[active.pk].status, "OPEN")
        self.assertEqual(rows[cancelled.pk].status, "CANCELLED_WITH_CONTRACT")
        self.assertTrue(timezone.is_aware(rows[cancelled.pk].deadline))
        self.assertEqual(list(type(active).objects.order_by("pk").values()), before)

    def test_inconsistent_hire_aborts_the_whole_migration(self):
        self.historical_hire("ACTIVE")
        broken = self.historical_hire("ACTIVE")
        type(broken).objects.filter(pk=broken.pk).update(amount=9)
        try:
            with self.assertRaisesRegex(ValueError, str(broken.public_id)):
                self.migrate(self.target)
            self.assertNotIn("contracts_contractmilestone", connection.introspection.table_names())
        finally:
            type(broken).objects.filter(pk=broken.pk).update(amount=10)
