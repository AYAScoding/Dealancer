from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch

from django.db import IntegrityError, connection, connections
from django.http import Http404
from django.test import TestCase, TransactionTestCase
from rest_framework.test import APIClient

from users.models import CustomUser, Skill, SkillCategory
from .models import Bid, Contract, Job
from .services import accept_bid
from .proposals import publish_terms


class MarketplaceFixtures:
    def setUp(self):
        super().setUp()
        self.api = APIClient()
        self.category = SkillCategory.objects.create(name="Design")
        self.skill = Skill.objects.create(category=self.category, name="Drawing")
        self.owner = self.account("owner", "CLIENT")
        self.first = self.account("first", "FREELANCER")
        self.second = self.account("second", "FREELANCER")
        self.job = self.make_job()
        self.bid = self.make_bid(self.first)
        self.rival = self.make_bid(self.second)
        self.api.force_authenticate(self.owner)

    def account(self, name, role):
        user = CustomUser.objects.create_user(email=f"{name}@example.invalid", role=role)
        if role == "CLIENT":
            profile = user.client_profile
            profile.company_name = "Studio"
            profile.industry = "Design"
        else:
            profile = user.freelancer_profile
            profile.bio = "Designer"
            profile.hourly_rate = 20
            profile.categories.add(self.category)
            profile.skills.add(self.skill)
        profile.save()
        return user

    def make_job(self):
        job = Job.objects.create(client=self.owner, title="Logo", budget_min=10, budget_max=100)
        job.categories.add(self.category)
        return job

    def make_bid(self, freelancer):
        bid = Bid.objects.create(job=self.job, freelancer=freelancer, proposed_amount="42.50",
                                  estimated_days=2, cover_letter="Proposal")

        bid.refresh_from_db()
        return publish_terms(bid, {}, None)

    def hire(self):
        return self.api.post(f"/api/bids/{self.bid.public_id}/accept/")

    def assert_hired(self, winner):
        contract = Contract.objects.get(job=self.job)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, Job.Status.IN_PROGRESS)
        self.assertEqual(self.job.bids.get(status=Bid.Status.ACCEPTED).pk, winner.pk)
        self.assertEqual(self.job.bids.exclude(pk=winner.pk).get().status, Bid.Status.REJECTED)
        self.assertEqual(contract.accepted_bid_id, winner.pk)
        self.assertEqual(contract.freelancer_id, winner.freelancer_id)
        self.assertEqual(contract.client_id, self.owner.pk)
        winner.refresh_from_db()
        self.assertEqual(contract.amount, winner.proposed_amount)
        self.assertEqual(contract.status, Contract.Status.ACTIVE)
        self.assertEqual(list(contract.execution_milestones.values_list("source_id", flat=True)),
                         list(contract.hired_version.milestones.values_list("pk", flat=True)))


class MarketplaceTests(MarketplaceFixtures, TestCase):
    def test_hire_and_repeat(self):
        with patch("jobs.services.send_hiring_emails.delay") as notify:
            with self.captureOnCommitCallbacks(execute=True):
                self.assertEqual(self.hire().status_code, 200)
                notify.assert_not_called()
                self.assertEqual(self.hire().status_code, 409)
            notify.assert_called_once_with(self.job.pk, self.bid.pk)
        self.assert_hired(self.bid)

    def test_unauthorized_hire(self):
        for actor, expected in [(None, 401), (self.first, 403), (self.account("other", "CLIENT"), 404)]:
            self.api.force_authenticate(actor)
            self.assertEqual(self.hire().status_code, expected)
        self.assertFalse(Contract.objects.exists())

    def test_notification_failure_preserves_hire(self):
        with patch("jobs.services.send_hiring_emails.delay", side_effect=RuntimeError("offline")):
            with self.assertLogs("django", level="ERROR"), self.captureOnCommitCallbacks(execute=True):
                self.assertEqual(self.hire().status_code, 200)
        self.assert_hired(self.bid)

    def test_bid_creation_and_closed_job(self):
        job = self.make_job()
        payload = {"job": job.public_id, "estimated_days": 2, "proposed_amount": 40, "cover_letter": "Offer"}
        self.assertEqual(self.api.post("/api/bids/", payload).status_code, 403)
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.post("/api/bids/", payload).status_code, 201)
        self.assertEqual(self.api.post("/api/bids/", payload).status_code, 400)
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.patch(f"/api/jobs/{job.public_id}/update_status/", {"status": "CANCELLED"}).status_code, 200)
        self.api.force_authenticate(self.second)
        self.assertEqual(self.api.post("/api/bids/", payload).status_code, 400)

    def test_hired_records_survive_delete_requests(self):
        self.assertEqual(self.hire().status_code, 200)
        self.assertEqual(self.api.delete(f"/api/jobs/{self.job.public_id}/").status_code, 409)
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.delete(f"/api/bids/{self.bid.public_id}/").status_code, 409)
        self.assert_hired(self.bid)

    def test_non_pending_hire(self):
        for state in (Bid.Status.WITHDRAWN, Bid.Status.REJECTED):
            self.bid.status = state
            self.bid.save()
            self.assertEqual(self.hire().status_code, 409)
        self.assertFalse(Contract.objects.exists())

    def test_bid_must_belong_to_locked_job(self):
        with self.assertRaises(Http404):
            accept_bid(self.owner, self.make_job().pk, self.bid.pk)
        self.assertFalse(Contract.objects.exists())

    def test_contract_creation_failure_rolls_back(self):
        with self.captureOnCommitCallbacks() as callbacks:
            with patch.object(Contract.objects, "create", side_effect=IntegrityError("test failure")):
                with self.assertRaises(IntegrityError):
                    accept_bid(self.owner, self.job.pk, self.bid.pk)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, Job.Status.OPEN)
        self.assertEqual(self.job.bids.filter(status=Bid.Status.PENDING).count(), 2)
        self.assertFalse(Contract.objects.exists())
        self.assertFalse(callbacks)

    def assert_transition(self, action, state, actor):
        self.assertEqual(self.hire().status_code, 200)
        contract = Contract.objects.get()
        self.api.force_authenticate(actor)
        url = f"/api/contracts/{contract.public_id}/{action}/"
        self.assertEqual(self.api.patch(url).status_code, 200)
        self.assertEqual(self.api.patch(url).status_code, 409)
        contract.refresh_from_db()
        self.assertEqual(contract.status, state)
        self.assertEqual(contract.job.status, state)

    def test_manual_completion_requires_milestone_approval(self):
        self.assertEqual(self.hire().status_code, 200)
        contract = Contract.objects.get()
        for actor in (self.first, self.owner):
            self.api.force_authenticate(actor)
            self.assertEqual(self.api.patch(f"/api/contracts/{contract.public_id}/complete/").status_code, 409)
        self.assert_hired(self.bid)

    def test_owner_can_cancel(self):
        self.assert_transition("cancel", Job.Status.CANCELLED, self.owner)

    def test_job_status_route_and_permissions(self):
        url = f"/api/jobs/{self.job.public_id}/update_status/"
        self.assertEqual(self.api.patch(url, {"status": "COMPLETED"}).status_code, 409)
        self.assertEqual(self.hire().status_code, 200)
        self.api.force_authenticate(self.second)
        self.assertEqual(self.api.patch(f"/api/contracts/{Contract.objects.get().public_id}/cancel/").status_code, 404)
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.patch(url, {"status": "COMPLETED"}).status_code, 409)
        contract = Contract.objects.get()
        self.assertEqual(contract.job.status, "IN_PROGRESS")
        self.assertEqual(contract.status, "ACTIVE")
        self.assertEqual(self.api.patch(url, {"status": "OPEN"}).status_code, 400)

    def test_bid_edit_withdraw_and_budget(self):
        job_url = f"/api/jobs/{self.job.public_id}/"
        self.assertEqual(self.api.patch(job_url, {"budget_max": 0}).status_code, 400)
        self.assertEqual(self.api.patch(job_url, {"budget_min": 0, "budget_max": 0}).status_code, 200)
        bid_url = f"/api/bids/{self.bid.public_id}/"
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.patch(bid_url, {"job": self.make_job().public_id}).status_code, 400)
        self.bid.refresh_from_db()
        self.assertEqual(self.bid.job_id, self.job.pk)
        self.assertEqual(self.api.patch(bid_url, {"estimated_days": 3}).status_code, 200)
        self.assertEqual(self.api.patch(bid_url + "withdraw/").status_code, 200)
        self.assertEqual(self.api.patch(bid_url, {"estimated_days": 4}).status_code, 409)


class ConcurrentHiringTests(MarketplaceFixtures, TransactionTestCase):
    def test_competing_hires(self):
        self.assertEqual(connection.vendor, "postgresql")
        ready = Barrier(2, timeout=10)

        def compete(bid):
            def synchronize(execute, sql, params, many, context):
                if "FOR UPDATE" in sql.upper():
                    ready.wait()
                return execute(sql, params, many, context)

            try:
                api = APIClient()
                api.force_authenticate(CustomUser.objects.get(pk=self.owner.pk))
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_backend_pid()")
                    pid = cursor.fetchone()[0]
                with connection.execute_wrapper(synchronize):
                    response = api.post(f"/api/bids/{bid.public_id}/accept/")
                return response.status_code, pid
            finally:
                connections.close_all()

        with patch("jobs.services.send_hiring_emails.delay") as notify, ThreadPoolExecutor(2) as pool:
            outcomes = list(pool.map(compete, [self.bid, self.rival]))
        codes, pids = zip(*outcomes)
        self.assertCountEqual(codes, [200, 409])
        self.assertNotEqual(*pids)
        winner = [self.bid, self.rival][codes.index(200)]
        self.assert_hired(winner)
        notify.assert_called_once_with(self.job.pk, winner.pk)
