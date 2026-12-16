from uuid import UUID, uuid4

from django.db import IntegrityError, transaction
from django.test import TestCase

from .models import Contract, Job, NegotiationRequest
from .proposals import publish_terms
from .tests import MarketplaceFixtures


class ResourceAccessTests(MarketplaceFixtures, TestCase):
    def setUp(self):
        super().setUp()
        self.stranger = self.account("outsider", "CLIENT")
        self.bid_url = f"/api/bids/{self.bid.public_id}/"
        self.job_url = f"/api/jobs/{self.job.public_id}/"

    def listed_ids(self, resource):
        response = self.api.get(f"/api/{resource}/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        return {row["id"] for row in (data["results"] if isinstance(data, dict) else data)}

    def test_scoped_lists_and_nested_proposals(self):
        bid_id = str(self.bid.public_id)
        self.assertEqual(self.api.get(self.bid_url).json()["id"], bid_id)
        self.assertEqual(self.listed_ids("bids"), {bid_id, str(self.rival.public_id)})
        self.api.force_authenticate(self.first)
        self.assertEqual(self.listed_ids("bids"), {bid_id})
        own, = self.api.get(self.job_url).json()["bids"]
        self.assertEqual(own["id"], bid_id)
        self.assertEqual(own["job"], str(self.job.public_id))
        self.assertEqual(own["proposal_version_id"], str(self.bid.current_version.public_id))
        self.assertEqual(own["milestones"][0]["id"], str(self.bid.milestones.get().public_id))
        self.assertNotIn("email", own)
        self.api.force_authenticate(self.stranger)
        self.assertEqual(self.api.get(self.job_url).json()["bids"], [])
        self.assertEqual(self.listed_ids("bids"), set())
        self.assertEqual(self.api.get(self.bid_url).status_code, 404)
        self.assertEqual(self.api.get(self.bid_url + "negotiations/").status_code, 404)
        self.assertEqual(self.api.patch(self.job_url, {"title": "Changed"}).status_code, 404)
        self.assertEqual(self.api.delete(self.job_url).status_code, 404)
        self.assertEqual(self.api.post(self.bid_url + "accept/").status_code, 404)
        self.api.force_authenticate(self.second)
        self.assertEqual(self.api.patch(self.bid_url, {"cover_letter": "Changed"}).status_code, 404)
        self.assertEqual(self.api.patch(self.bid_url + "withdraw/").status_code, 404)
        self.assertEqual(self.api.delete(self.bid_url).status_code, 404)

    def test_closed_jobs_and_contract_visibility(self):
        self.assertEqual(self.hire().status_code, 200)
        contract = Contract.objects.get()
        contract_url = f"/api/contracts/{contract.public_id}/"
        for actor in (self.first, self.owner):
            self.api.force_authenticate(actor)
            self.assertIn(str(self.job.public_id), self.listed_ids("jobs"))
            self.assertEqual(self.listed_ids("contracts"), {str(contract.public_id)})
            data = self.api.get(contract_url).json()
            self.assertEqual(data["job"], str(self.job.public_id))
            self.assertEqual(data["accepted_bid"], str(self.bid.public_id))
            self.assertEqual(data["hired_version"], str(self.bid.current_version.public_id))
        self.api.force_authenticate(self.second)
        self.assertEqual(self.api.get(self.job_url).status_code, 200)
        self.assertEqual(self.listed_ids("contracts"), set())
        self.api.force_authenticate(self.stranger)
        self.assertEqual(self.listed_ids("jobs"), set())
        self.assertEqual(self.api.get(self.job_url).status_code, 404)
        self.assertEqual(self.api.get(contract_url).status_code, 404)
        for action in ("complete/", "cancel/"):
            self.assertEqual(self.api.patch(contract_url + action).status_code, 404)
        self.api.force_authenticate(self.account("unrelated_worker", "FREELANCER"))
        terms = {"estimated_days": 1, "cover_letter": "Work", "proposed_amount": "10"}
        hidden = self.api.post("/api/bids/", {**terms, "job": str(self.job.public_id)})
        absent = self.api.post("/api/bids/", {**terms, "job": str(uuid4())})
        self.assertEqual((hidden.status_code, hidden.json()), (400, absent.json()))
        contract.refresh_from_db()
        self.assertEqual(contract.status, Contract.Status.ACTIVE)

    def test_cross_job_rounds_and_versions(self):
        other_job = self.make_job()
        other_bid = other_job.bids.create(freelancer=self.first, cover_letter="Other", proposed_amount=10,
                                          estimated_days=2)
        publish_terms(other_bid, {}, None)
        other_round = other_bid.negotiations.create(target_version=other_bid.current_version, client_comment="Private")
        own_round = self.bid.negotiations.create(target_version=self.bid.current_version, client_comment="First")
        self.api.force_authenticate(self.first)
        for rid in (other_round.public_id, uuid4()):
            response = self.api.post(self.bid_url + f"negotiations/{rid}/respond/", {
                "proposal_version_id": str(self.bid.current_version.public_id), "decision": "ACCEPT"})
            self.assertEqual(response.status_code, 404)
        self.api.force_authenticate(self.owner)
        review = self.api.post(self.bid_url + f"negotiations/{other_round.public_id}/review/", {
            "proposal_version_id": str(self.bid.current_version.public_id), "decision": "AGREE"})
        self.assertEqual(review.status_code, 404)
        self.assertEqual(self.api.post(self.bid_url + "accept/", {
            "proposal_version_id": str(other_bid.current_version.public_id),
            "negotiation_id": str(other_round.public_id)}).status_code, 409)
        self.assertEqual(self.api.get(self.bid_url + "negotiations/").json()["results"][0]["id"],
                         str(own_round.public_id))
        self.assertFalse(Contract.objects.exists())
        self.assertEqual(NegotiationRequest.objects.filter(state="AWAITING_FREELANCER").count(), 2)

    def test_no_integer_routes_or_references(self):
        for path in (f"jobs/{self.job.pk}", f"bids/{self.bid.pk}", "contracts/1",
                     f"bids/{self.bid.public_id}/negotiations/1/respond"):
            self.assertEqual(self.api.get(f"/api/{path}/").status_code, 404)
        for key in ("proposal_version_id", "negotiation_id"):
            self.assertEqual(self.api.post(self.bid_url + "accept/", {key: 1}, format="json").status_code, 400)
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.post("/api/bids/", {"job": self.job.pk, "estimated_days": 1,
                             "proposed_amount": 10, "cover_letter": "Work"}, format="json").status_code, 400)
        self.assertFalse(Contract.objects.exists())

    def test_database_guards_for_each_public_id(self):
        round_ = self.bid.negotiations.create(target_version=self.bid.current_version, client_comment="Conditions")
        self.api.post(f"/api/bids/{self.rival.public_id}/accept/")
        for item in (self.job, self.bid, self.bid.current_version, self.bid.milestones.get(), round_,
                     Contract.objects.get()):
            self.assertEqual(UUID(str(item.public_id)).version, 4)
            with self.assertRaises(IntegrityError), transaction.atomic():
                type(item).objects.filter(pk=item.pk).update(public_id=uuid4())
        for invalid in (self.job.public_id, UUID("00000000-0000-1000-8000-000000000001")):
            with self.assertRaises(IntegrityError), transaction.atomic():
                Job.objects.create(public_id=invalid, client=self.owner, budget_min=1, budget_max=2)
