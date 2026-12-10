from unittest.mock import patch

from django.db import IntegrityError, transaction
from django.test import TestCase

from .models import Bid, Contract, Job, ProposalVersion, ProposedMilestone
from .tests import MarketplaceFixtures


class ProposalTests(MarketplaceFixtures, TestCase):
    def setUp(self):
        super().setUp()
        self.api.force_authenticate(self.first)
        self.open_job = self.make_job()
        self.payload = {"job": self.open_job.public_id, "cover_letter": "Delivery", "proposed_amount": "0.30",
                        "estimated_days": 4}
        self.plan = [{"scope": "Draft", "due_day": 2, "amount": "0.10"},
                     {"scope": "Delivery", "due_day": 4, "amount": "0.20"}]

    def submit(self, **fields):
        return self.api.post("/api/bids/", {**self.payload, **fields}, format="json")

    def test_revision_and_pinned_hire(self):
        response = self.submit(milestones=self.plan)
        self.assertEqual(response.status_code, 201, response.data)
        first = ProposalVersion.objects.get(public_id=response.data["proposal_version_id"])
        url = f"/api/bids/{first.bid.public_id}/"
        revised = self.api.patch(url, {"cover_letter": "Updated scope"}, format="json")
        self.assertEqual(revised.status_code, 200, revised.data)
        self.assertNotEqual(revised.data["milestones"][0]["id"], response.data["milestones"][0]["id"])
        for old, new in zip(response.data["milestones"], revised.data["milestones"], strict=True):
            self.assertEqual({k: v for k, v in old.items() if k != "id"},
                             {k: v for k, v in new.items() if k != "id"})
        second = ProposalVersion.objects.get(public_id=revised.data["proposal_version_id"])
        self.assertEqual(second.number, 2)
        stale_edit = self.api.patch(url, {"proposal_version_id": first.public_id, "estimated_days": 4})
        self.assertEqual(stale_edit.status_code, 409)
        self.assertEqual(second.bid.versions.count(), 2)
        first.refresh_from_db()
        self.assertEqual(first.cover_letter, "Delivery")
        self.assertEqual(self.api.delete(url).status_code, 409)
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.delete(f"/api/jobs/{self.open_job.public_id}/").status_code, 409)
        for payload in ({}, {"proposal_version_id": first.public_id}, {"proposal_version_id": str(self.bid.current_version.public_id)}):
            self.assertEqual(self.api.post(url + "accept/", payload).status_code, 409)
        # Legacy bid columns cannot change binding terms or flat reads.
        Bid.objects.filter(pk=first.bid_id).update(proposed_amount="9.00", cover_letter="Stale mirror")
        hired = self.api.post(url + "accept/", {"proposal_version_id": second.public_id})
        self.assertEqual(hired.status_code, 200)
        self.assertEqual(hired.data["proposed_amount"], "0.30")
        contract = Contract.objects.get()
        self.assertEqual(contract.hired_version, second)
        self.assertEqual(contract.amount, second.proposed_amount)
        detail = self.api.get(f"/api/contracts/{contract.public_id}/").data
        self.assertEqual(detail["bid_cover_letter"], "Updated scope")
        self.assertEqual(detail["milestones"], revised.data["milestones"])

    def test_legacy_and_hourly(self):
        self.open_job.budget_type = Job.BudgetType.HOURLY
        self.open_job.save()
        self.assertEqual(self.submit(milestones=self.plan).status_code, 400)
        result = self.submit()
        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.data["milestones"], [{"id": str(self.open_job.bids.get().milestones.get().public_id), "position": 1, "scope": "Delivery", "due_day": 4, "amount": None}])
        hourly = [{"scope": item["scope"], "due_day": item["due_day"]} for item in self.plan]
        updated = self.api.patch(f"/api/bids/{result.data['id']}/", {"milestones": hourly}, format="json")
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.data["proposed_amount"], "0.30")

    def test_invalid_plans(self):
        for milestones in ([], self.plan[::-1], self.plan[:1], [{**self.plan[1], "amount": "0.29"}],
                           [{**self.plan[1], "due_day": 5}], [{"scope": "Missing price", "due_day": 4}],
                           [{**self.plan[1], "scope": ""}], [{**self.plan[1], "amount": "-1"}]):
            with self.subTest(milestones=milestones):
                self.assertEqual(self.submit(milestones=milestones).status_code, 400)
                self.assertFalse(self.open_job.bids.exists())

    def test_database_snapshot_protection(self):
        version = self.bid.current_version
        for operation in (lambda: ProposalVersion.objects.filter(pk=version.pk).update(cover_letter="changed"),
                          lambda: version.milestones.update(due_day=1),
                          lambda: version.milestones.all().delete(),
                          lambda: version.milestones.create(position=2, scope="late", due_day=2, amount=0)):
            with self.assertRaises(IntegrityError), transaction.atomic():
                operation()

    def test_milestone_failure_rolls_back_submission(self):
        with patch.object(ProposedMilestone.objects, "bulk_create", side_effect=IntegrityError("test")):
            with self.assertRaises(IntegrityError):
                self.submit(milestones=self.plan)
        self.assertFalse(self.open_job.bids.exists())
