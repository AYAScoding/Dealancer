from datetime import timedelta
from decimal import Decimal
from io import StringIO
from unittest.mock import patch
from uuid import UUID, uuid4

from django.core.management import call_command
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from jobs.models import Contract
from jobs.tests import MarketplaceFixtures
from .models import ContractMilestone


class ExecutionTests(MarketplaceFixtures, TestCase):
    def hire_plan(self, hourly=False):
        job = self.make_job()
        if hourly:
            job.budget_type = "HOURLY"
            job.save(update_fields=["budget_type"])
        plan = [{"scope": "Design", "due_day": 3}, {"scope": "Handoff", "due_day": 3}]
        if not hourly:
            for step, amount in zip(plan, ["0.10", "0.20"]):
                step["amount"] = amount
        self.api.force_authenticate(self.first)
        result = self.api.post("/api/bids/", {"job": str(job.public_id), "cover_letter": "Project",
                               "proposed_amount": "0.30", "estimated_days": 3, "milestones": plan}, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        self.api.force_authenticate(self.owner)
        hired = self.api.post(f"/api/bids/{result.data['id']}/accept/", {
            "proposal_version_id": result.data["proposal_version_id"]})
        self.assertEqual(hired.status_code, 200, hired.data)
        return Contract.objects.get(job=job)

    def test_fixed_parallel_and_hourly_terms(self):
        for hourly in (False, True):
            contract = self.hire_plan(hourly)
            rows = list(contract.execution_milestones.select_related("source"))
            self.assertEqual([r.position for r in rows], [1, 2])
            self.assertEqual([r.amount for r in rows], [None, None] if hourly else [Decimal("0.10"), Decimal("0.20")])
            self.assertEqual(contract.amount, Decimal("0.30"))
            for row in rows:
                self.assertEqual(row.source.version_id, contract.hired_version_id)
                self.assertEqual((row.title, row.scope), (row.source.scope, row.source.scope))
                self.assertEqual(row.deadline, contract.created_at + timedelta(days=3))
                self.assertTrue(timezone.is_aware(row.deadline))
                self.assertEqual(row.status, "OPEN")
        out = StringIO()
        call_command("audit_marketplace", stdout=out)
        self.assertIn("Findings: 0.", out.getvalue())

    def test_participant_reads_and_parent_binding(self):
        self.assertEqual(self.hire().status_code, 200)
        contract = Contract.objects.get()
        other = self.hire_plan()
        milestone = contract.execution_milestones.get()
        url = f"/api/contracts/{contract.public_id}/milestones/"
        detail = url + f"{milestone.public_id}/"
        for actor in (self.first, self.owner):
            self.api.force_authenticate(actor)
            entry, = self.api.get(url).json()["results"]
            self.assertEqual(entry, self.api.get(detail).json())
            self.assertEqual(entry["deadline_state"], "UPCOMING")
            for key, obj in (("contract", contract), ("source_milestone", milestone.source), ("id", milestone)):
                self.assertEqual(UUID(entry[key]), obj.public_id)
                self.assertEqual(UUID(entry[key]).version, 4)
            self.assertEqual(self.api.get(url + f"{other.execution_milestones.first().public_id}/").status_code, 404)
            self.assertEqual(self.api.get(url + f"{milestone.pk}/").status_code, 404)
            self.assertEqual(self.api.patch(detail, {"scope": "changed"}).status_code, 405)
            self.assertEqual(self.api.delete(detail).status_code, 405)
            self.assertEqual(self.api.post(url, {}).status_code, 405)
        with patch("contracts.serializers.timezone.now", return_value=milestone.deadline):
            self.assertEqual(self.api.get(detail).json()["deadline_state"], "OVERDUE")
        for actor, code in ((self.second, 404), (self.account("other", "CLIENT"), 404), (None, 401)):
            self.api.force_authenticate(actor)
            for path in (url, detail):
                self.assertEqual(self.api.get(path).status_code, code)

    def test_both_parent_cancellation_routes(self):
        for route, status, expected in (("contract", "CANCELLED", "CANCELLED_WITH_CONTRACT"),
                                        ("job", "CANCELLED", "CANCELLED_WITH_CONTRACT")):
            contract = self.hire_plan()
            if route == "contract":
                self.api.force_authenticate(self.first)
                url = f"/api/contracts/{contract.public_id}/cancel/"
            else:
                url = f"/api/jobs/{contract.job.public_id}/update_status/"
            self.assertEqual(self.api.patch(url, {"status": status}).status_code, 200)
            self.assertEqual(self.api.patch(url, {"status": status}).status_code, 409)
            self.assertEqual(list(contract.execution_milestones.values_list("status", flat=True)), [expected] * 2)
            result = self.api.get(f"/api/contracts/{contract.public_id}/milestones/").json()
            self.assertEqual([item["deadline_state"] for item in result["results"]], ["CLOSED"] * 2)

    def test_invalid_stored_total_or_unrepresentable_deadline_aborts_hiring(self):
        for number, day, allocation in ((2, 1, 1), (3, 2147483647, Decimal("42.50"))):
            version = self.bid.versions.create(number=number, budget_type="FIXED", cover_letter="Delivery",
                                               estimated_days=day, proposed_amount=self.bid.proposed_amount)
            version.milestones.create(position=1, scope="Delivery", due_day=day, amount=allocation)
            self.bid.current_version = version
            self.bid.save(update_fields=["current_version"])
            result = self.api.post(f"/api/bids/{self.bid.public_id}/accept/",
                                   {"proposal_version_id": str(version.public_id)})
            self.assertEqual(result.status_code, 409)
            self.assertFalse(Contract.objects.exists())
            self.assertFalse(ContractMilestone.objects.exists())

    def test_storage_and_admin_protect_agreement(self):
        self.assertEqual(self.hire().status_code, 200)
        row = ContractMilestone.objects.get()
        for change in ({"scope": "edited"}, {"title": "different"}, {"deadline": None}, {"amount": 3},
                       {"position": 2}, {"public_id": uuid4()}, {"status": "CLOSED_WITH_CONTRACT"}):
            with self.assertRaises(IntegrityError), transaction.atomic():
                ContractMilestone.objects.filter(pk=row.pk).update(**change)
        with self.assertRaises(IntegrityError), transaction.atomic():
            row.delete()
        self.owner.is_staff = self.owner.is_superuser = True
        self.owner.save()
        self.client.force_login(self.owner)
        prefix = "admin:contracts_contractmilestone_"
        for url in (reverse(prefix + "add"), reverse(prefix + "change", args=[row.pk]),
                    reverse(prefix + "delete", args=[row.pk])):
            self.assertEqual(self.client.post(url, {"scope": "edit"}).status_code, 403)
        self.assertEqual(self.client.get(reverse(prefix + "change", args=[row.pk])).status_code, 200)

    def test_milestone_failure_rolls_back_hiring_and_notification(self):
        competing = self.rival.negotiations.create(target_version=self.rival.current_version, client_comment="Change")
        with self.captureOnCommitCallbacks() as callbacks:
            with patch.object(ContractMilestone.objects, "bulk_create", side_effect=IntegrityError("test")):
                with self.assertRaises(IntegrityError):
                    self.hire()
        self.assertEqual(callbacks, [])
        self.assertFalse(Contract.objects.exists())
        self.assertFalse(ContractMilestone.objects.exists())
        competing.refresh_from_db()
        self.job.refresh_from_db()
        self.assertEqual(competing.state, "AWAITING_FREELANCER")
        self.assertEqual(self.job.status, "OPEN")
        self.assertEqual(self.job.bids.filter(status="PENDING").count(), 2)

    def test_audit_detects_incomplete_plan_and_status_drift(self):
        contract = self.hire_plan()
        Contract.objects.filter(pk=contract.pk).update(status="CANCELLED")
        out = StringIO()
        call_command("audit_marketplace", stdout=out)
        self.assertIn("execution milestone differs", out.getvalue())
        # Construct a missing execution plan through the ORM, bypassing the hiring service.
        Contract.objects.create(job=self.job, client=self.owner, freelancer=self.first, accepted_bid=self.bid,
                                hired_version=self.bid.current_version, amount=self.bid.proposed_amount)
        out = StringIO()
        call_command("audit_marketplace", stdout=out)
        self.assertIn("incomplete execution milestone plan", out.getvalue())
