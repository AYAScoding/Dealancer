from io import StringIO
from unittest.mock import patch
from uuid import UUID, uuid4

from django.contrib import admin
from django.core.management import call_command
from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from jobs.models import Contract, Job
from .models import CancellationRequest, ContractActivity
from .test_deliveries import DeliveryFixtures


class CancellationTests(DeliveryFixtures, TestCase):
    def setUp(self):
        super().setUp()
        self.url = self.base + "cancellations/"

    def start(self, actor):
        self.api.force_authenticate(actor)
        response = self.api.post(self.url, {"reason": "  Project paused  "})
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["status"], "PENDING")
        self.assertEqual(response.data["reason"], "Project paused")
        self.assertEqual(response.data["requester_id"], str(actor.pk))
        self.assertEqual(response.data["contract"], str(self.contract.public_id))
        self.assertEqual(UUID(response.data["id"]).version, 4)
        self.assertIsNone(response.data["resolved_at"])
        return self.url + response.data["id"] + "/"

    def audit(self):
        out = StringIO()
        call_command("audit_marketplace", stdout=out)
        return out.getvalue()

    def assert_active(self):
        self.contract.refresh_from_db()
        self.assertEqual((self.contract.status, self.contract.job.status), ("ACTIVE", "IN_PROGRESS"))

    def test_participants_only_and_exact_parent(self):
        path = self.start(self.first)
        for outsider in (self.second, self.account("another", "CLIENT")):
            self.api.force_authenticate(outsider)
            self.assertEqual(self.api.get(self.url).status_code, 404)
            self.assertEqual(self.api.post(self.url, {"reason": "Stop"}).status_code, 404)
            self.assertEqual(self.api.post(path + "respond/", {"decision": "APPROVE"}).status_code, 404)
            self.assertEqual(self.api.post(path + "withdraw/").status_code, 404)
            self.assertEqual(self.api.get(self.base + "activity/").status_code, 404)
        self.api.force_authenticate(self.owner)
        self.job = self.make_job()
        self.bid = self.make_bid(self.first)
        self.assertEqual(self.hire().status_code, 200)
        other = path.replace(str(self.contract.public_id), str(self.job.contract.public_id))
        self.assertEqual(self.api.post(other + "respond/", {"decision": "APPROVE"}).status_code, 404)
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.post(other + "withdraw/").status_code, 404)
        self.assertEqual(self.api.get(f"/api/contracts/{self.contract.pk}/cancellations/").status_code, 404)
        self.assertEqual(CancellationRequest.objects.get().status, "PENDING")

    def test_invalid_payload_self_response_and_duplicate(self):
        for body in ({}, {"reason": " "}, {"reason": "Stop", "status": "APPROVED"},
                     {"reason": "Stop", "requester_id": str(self.first.pk)}):
            self.assertEqual(self.api.post(self.url, body, format="json").status_code, 400)
        path = self.start(self.owner)
        for decision in ("APPROVE", "DECLINE"):
            self.assertEqual(self.api.post(path + "respond/", {"decision": decision}).status_code, 403)
        self.assertEqual(self.api.post(path + "respond/", {"decision": "WITHDRAW"}).status_code, 400)
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.post(path + "withdraw/").status_code, 403)
        self.assertEqual(self.api.post(self.url, {"reason": "Me too"}).status_code, 409)
        self.assertEqual(self.api.patch(self.base + "cancel/").status_code, 409)
        self.assertEqual(CancellationRequest.objects.get().status, "PENDING")
        self.assert_active()

    def test_withdraw_decline_reopen_and_approve_preserves_history(self):
        first = self.start(self.owner)
        withdrawn = self.api.post(first + "withdraw/")
        self.assertEqual(withdrawn.status_code, 200)
        self.assertIsNone(withdrawn.data["responder_id"])
        self.assertEqual(self.api.post(first + "withdraw/").status_code, 409)
        self.assert_active()
        second = self.start(self.first)
        self.api.force_authenticate(self.owner)
        result = self.api.post(second + "respond/", {"decision": "DECLINE", "comment": "Continue"})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.data["response_comment"], "Continue")
        self.assert_active()
        third = self.start(self.first)
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.post(second + "respond/", {"decision": "APPROVE"}).status_code, 409)
        self.assertEqual(self.api.patch(f"/api/jobs/{self.job.public_id}/update_status/",
                                        {"status": "CANCELLED"}).status_code, 409)
        approved = self.api.post(third + "respond/", {"decision": "APPROVE", "comment": "Agreed"})
        self.assertEqual(approved.status_code, 200, approved.data)
        self.assertEqual(approved.data["responder_id"], str(self.owner.pk))
        self.assertEqual(self.api.post(third + "respond/", {"decision": "DECLINE"}).status_code, 409)
        self.assertEqual(self.api.post(self.url, {"reason": "Again"}).status_code, 409)
        self.contract.refresh_from_db()
        self.assertEqual((self.contract.status, self.contract.job.status), ("CANCELLED", "CANCELLED"))
        self.milestone.refresh_from_db()
        self.assertEqual(self.milestone.status, "CANCELLED_WITH_CONTRACT")
        for actor in (self.owner, self.first):
            self.api.force_authenticate(actor)
            rows = self.api.get(self.url).json()["results"]
            self.assertEqual([r["status"] for r in rows], ["APPROVED", "DECLINED", "WITHDRAWN"])
            self.assertTrue(all(r["resolved_at"] for r in rows))
            events = self.api.get(self.base + "activity/").json()["results"]
            self.assertEqual([e["cancellation_request_id"] for e in events], [r["id"] for r in rows for _ in range(2)])
            self.assertEqual([e["kind"] for e in events[::2]],
                             ["CANCELLED", "CANCELLATION_DECLINED", "CANCELLATION_WITHDRAWN"])
        self.assertIn("Findings: 0", self.audit())

    def test_pending_allows_revisions_and_completion_obsoletes_request(self):
        path = self.start(self.first)
        original = self.submit().data
        self.assertEqual(self.decide(original, "REQUEST_REVISION", comment="Fix").status_code, 201)
        self.assertEqual(CancellationRequest.objects.get().status, "PENDING")
        revision = self.submit(previous_submission_id=original["id"]).data
        self.assertEqual(self.decide(revision).status_code, 201)
        self.assertEqual(self.api.post(path + "respond/", {"decision": "APPROVE"}).status_code, 409)
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.post(path + "withdraw/").status_code, 409)
        item = CancellationRequest.objects.get()
        self.assertEqual(item.status, "OBSOLETE")
        self.assertIsNone(item.responder_id)
        self.assertIsNotNone(item.resolved_at)
        self.assertEqual(item.contract.status, "COMPLETED")
        self.assertEqual(item.contract.job.status, "COMPLETED")
        self.assertEqual(item.activities.get(kind="CANCELLATION_OBSOLETE").actor_id, self.owner.pk)
        self.assertIn("Findings: 0", self.audit())

    def test_cancellation_rollback_then_closes_revision_without_destroying_review(self):
        item = self.submit().data
        self.assertEqual(self.decide(item, "REQUEST_REVISION", comment="Fix").status_code, 201)
        path = self.start(self.first)
        self.api.force_authenticate(self.owner)
        with patch.object(ContractActivity, "save", side_effect=IntegrityError("activity failed")):
            with self.assertRaises(IntegrityError):
                self.api.post(path + "respond/", {"decision": "APPROVE"})
        self.assert_active()
        self.assertEqual(CancellationRequest.objects.get().status, "PENDING")
        self.milestone.refresh_from_db()
        self.assertEqual(self.milestone.status, "REVISION_REQUESTED")
        self.assertEqual(self.api.post(path + "respond/", {"decision": "APPROVE"}).status_code, 200)
        self.milestone.refresh_from_db()
        self.assertEqual(self.milestone.status, "CANCELLED_WITH_CONTRACT")
        self.assertEqual(self.api.get(self.path).json()["results"][0]["review"]["comment"], "Fix")
        self.assertIn("Findings: 0", self.audit())

    def test_database_and_admin_guards(self):
        inspector = admin.site._registry[CancellationRequest]
        self.assertFalse(inspector.has_add_permission(None))
        self.assertFalse(inspector.has_change_permission(None))
        self.assertFalse(inspector.has_delete_permission(None))
        with self.assertRaises(IntegrityError), transaction.atomic():
            CancellationRequest.objects.create(contract=self.contract, requester=self.second, reason="Stop")
        path = self.start(self.owner)
        with self.assertRaises(IntegrityError), transaction.atomic():
            CancellationRequest.objects.create(contract=self.contract, requester=self.first, reason="Stop")
        for table in (Contract, Job):
            with self.assertRaises(IntegrityError), transaction.atomic():
                table.objects.update(status="CANCELLED")
        rows = CancellationRequest.objects.all()
        for changes in ({"public_id": uuid4()}, {"reason": "rewrite"}, {"requester": self.first},
                        {"status": "APPROVED", "responder": self.second, "resolved_at": timezone.now()},
                        {"status": "APPROVED", "responder": self.owner, "resolved_at": timezone.now()}):
            with self.assertRaises(IntegrityError), transaction.atomic():
                rows.update(**changes)
        self.assertEqual(self.api.post(path + "withdraw/").status_code, 200)
        with self.assertRaises(IntegrityError), transaction.atomic():
            rows.update(status="PENDING", resolved_at=None)
        with self.assertRaises(IntegrityError), transaction.atomic():
            rows.delete()

    def test_audit_detects_missing_activity(self):
        item = CancellationRequest.objects.create(contract=self.contract, requester=self.first, reason="Pause")
        self.assertIn("inconsistent cancellation request", self.audit())
        with self.assertRaises(IntegrityError), transaction.atomic():
            ContractActivity.objects.create(contract=self.contract, cancellation_request=item,
                                            actor=self.owner, kind="CANCELLATION_REQUESTED")
        with self.assertRaises(IntegrityError), transaction.atomic():
            item.delete()
