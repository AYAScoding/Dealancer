from concurrent.futures import ThreadPoolExecutor
from io import StringIO
from threading import Barrier
from unittest.mock import patch
from uuid import UUID, uuid4

from django.contrib import admin
from django.contrib.auth.models import Group, Permission
from django.core.management import call_command
from django.db import IntegrityError, connection, connections, transaction
from django.test import TestCase, TransactionTestCase
from django.utils import timezone
from rest_framework.test import APIClient

from jobs.models import Contract
from jobs.proposals import publish_terms
from .models import ContractActivity, Dispute, DisputeAttachment, DisputeStatement, SubmissionReview
from .test_deliveries import DeliveryFixtures, upload


class DisputeFixtures(DeliveryFixtures):
    def setUp(self):
        super().setUp()
        self.mod = self.account("moderator", "CLIENT")
        self.grant = Permission.objects.get(content_type__app_label="contracts", codename="moderate_dispute")
        self.mod.user_permissions.add(self.grant)
        self.url = self.base + "disputes/"
        self.body = {"reason": "DELIVERY_QUALITY", "description": "Review the delivery",
                     "milestone_id": str(self.milestone.public_id)}

    def post(self, actor, path, data=None):
        self.api.force_authenticate(actor)
        return self.api.post(path, data or {}, format="json")

    def open_case(self, actor=None, **changes):
        result = self.post(actor or self.owner, self.url, {**self.body, **changes})
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(UUID(result.data["id"]).version, 4)
        self.assertEqual(result.data["status"], "OPEN")
        self.case = "/api/disputes/" + result.data["id"] + "/"
        return result.json()

    def start(self):
        result = self.post(self.mod, self.case + "start-review/")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["status"], "UNDER_REVIEW")

    def resolve(self, resolution="RESUME", **kwargs):
        return self.post(self.mod, self.case + "resolve/", {
            "resolution": resolution, "explanation": "Review complete", **kwargs,
        })

    def audit(self, command="audit_marketplace"):
        out = StringIO()
        call_command(command, stdout=out)
        return out.getvalue()


class DisputeTests(DisputeFixtures, TestCase):
    def test_freeze_retire_pending_then_resume(self):
        item = self.submit().data
        pending = self.post(self.first, self.base + "cancellations/", {"reason": "Stop"}).data
        path = self.base + "cancellations/" + pending["id"] + "/"
        result = self.open_case(self.first, cancellation_request_id=pending["id"], reason="CANCELLATION")
        self.assertEqual(result["superseded_request_id"], pending["id"])
        self.assertEqual(self.contract.cancellation_requests.get().status, "OBSOLETE")
        self.assertEqual(self.post(self.owner, self.url, self.body).status_code, 409)
        self.assertEqual(self.decide(item).status_code, 409)
        self.assertEqual(self.decide(item, "REQUEST_REVISION", comment="Fix").status_code, 409)
        self.assertEqual(self.api.get(self.path).status_code, 200)
        self.assertEqual(self.post(self.first, path + "withdraw/").status_code, 409)
        self.assertEqual(self.post(self.owner, path + "respond/", {"decision": "APPROVE"}).status_code, 409)
        self.assertEqual(self.post(self.owner, self.base + "cancellations/", {"reason": "Stop"}).status_code, 409)
        self.assertEqual(self.resolve().status_code, 409)
        self.start()
        self.assertEqual(self.decide(item).status_code, 409)
        self.assertIn("Findings: 0", self.audit())
        self.assertEqual(self.resolve(explanation=" ").status_code, 400)
        self.assertEqual(self.resolve().status_code, 200)
        self.assertEqual(self.resolve().status_code, 409)
        self.assertEqual(self.post(self.owner, path + "respond/", {"decision": "APPROVE"}).status_code, 409)
        self.assertEqual(self.decide(item).status_code, 201)
        self.assertEqual(self.post(self.first, self.url, self.body).status_code, 409)
        self.assertIn("Findings: 0", self.audit())

    def test_independent_moderator_only_and_explicit_grants(self):
        self.open_case()
        self.second.is_staff = True
        self.second.save()
        self.owner.user_permissions.add(self.grant)
        for actor in (self.first, self.owner):
            self.assertEqual(self.post(actor, self.case + "start-review/").status_code, 403)
        for superuser in (False, True):
            self.second.is_superuser = superuser
            self.second.save()
            self.api.force_authenticate(self.second)
            self.assertEqual(self.api.get("/api/disputes/").data["count"], 0)
            self.assertEqual(self.api.get(self.case).status_code, 404)
            self.assertEqual(self.api.get(self.url).status_code, 404)
            self.assertEqual(self.post(self.second, self.url, self.body).status_code, 404)
            self.assertEqual(self.post(self.second, self.case + "start-review/").status_code, 404)
        self.start()
        self.assertEqual(self.post(self.owner, self.case + "resolve/", {
            "resolution": "CANCEL", "explanation": "I agree"}).status_code, 403)
        self.mod.user_permissions.remove(self.grant)
        self.assertEqual(self.resolve().status_code, 404)
        group = Group.objects.create(name="Moderators")
        group.permissions.add(self.grant)
        self.mod.groups.add(group)
        self.assertEqual(self.resolve().status_code, 200)
        self.assertEqual(self.api.get(self.base).status_code, 404)
        self.assertEqual(self.api.get(self.case).status_code, 200)

    def test_private_statements_exact_parent_and_new_evidence_conflict(self):
        item = self.submit(files=[upload()]).data
        self.open_case()
        self.start()
        self.assertEqual(self.post(self.mod, self.case + "statements/", {"text": "No"}).status_code, 403)
        self.api.force_authenticate(self.first)
        url = self.case + "statements/"
        for files in ([upload("bad.exe")], [upload() for _ in range(6)]):
            self.assertEqual(self.api.post(url, {"text": "A", "files": files}, format="multipart").status_code, 400)
        evidence = self.api.post(url, {"text": "Details", "files": [upload("note.txt")]}, format="multipart")
        self.assertEqual(evidence.status_code, 201, evidence.data)
        file = evidence.data["attachments"][0]
        self.assertNotIn("storage_key", file)
        self.assertEqual(UUID(file["id"]).version, 4)
        path = url + evidence.data["id"] + "/attachments/" + file["id"] + "/download/"
        delivery = self.case + "submissions/" + item["id"] + "/attachments/" + item["attachments"][0]["id"] + "/download/"
        self.assertEqual(self.resolve().status_code, 409)
        latest = self.post(self.owner, url, {"text": "Reply"}).data["id"]
        self.assertEqual(self.resolve(latest_statement_id=evidence.data["id"]).status_code, 409)
        for actor in (self.mod, self.first, self.owner):
            self.api.force_authenticate(actor)
            self.assertEqual(self.api.get(url).data["count"], 2)
            self.assertEqual(self.api.get(self.case).data["submission"]["id"], item["id"])
            self.assertEqual(self.api.get(path.replace(evidence.data["id"], latest)).status_code, 404)
            for link in (path, delivery):
                response = self.api.get(link)
                self.assertEqual(response.status_code, 200)
                self.assertIn("attachment", response["Content-Disposition"])
                self.assertIn("no-store", response["Cache-Control"])
                self.assertEqual(b"".join(response.streaming_content), b"Work in progress")
        self.api.force_authenticate(self.second)
        for link in (url, path, delivery):
            self.assertEqual(self.api.get(link).status_code, 404)
        self.assertEqual(self.post(self.second, url, {"text": "No"}).status_code, 404)
        self.assertEqual(self.resolve(latest_statement_id=latest).status_code, 200)
        self.assertEqual(self.post(self.first, url, {"text": "Late"}).status_code, 409)
        self.assertIn("Orphans: 0. Missing: 0", self.audit("audit_delivery_files"))
        self.assertIn("Findings: 0", self.audit())
        self.open_case(self.first)
        self.assertEqual(self.api.get(path.replace(url, self.case + "statements/")).status_code, 404)
        (self.root / DisputeAttachment.objects.get().storage_key).unlink()
        self.assertIn(file["id"], self.audit("audit_delivery_files"))

    def test_revision_and_approval_use_exact_version_and_real_reviewer(self):
        original = self.submit().data
        self.open_case()
        self.start()
        self.assertEqual(self.resolve("REQUIRE_REVISION", submission_id=original["id"], version=1).status_code, 200)
        self.assertEqual(SubmissionReview.objects.get().reviewer, self.mod)
        self.open_case()
        self.start()
        self.assertEqual(self.resolve("APPROVE_SUBMISSION", submission_id=original["id"], version=1).status_code, 409)
        self.assertEqual(self.resolve().status_code, 200)
        revision = self.submit(previous_submission_id=original["id"]).data
        self.open_case(self.first)
        self.start()
        self.assertEqual(self.resolve("APPROVE_SUBMISSION").status_code, 400)
        for uid, number in ((original["id"], 1), (revision["id"], 1), (str(uuid4()), 2)):
            self.assertEqual(self.resolve("APPROVE_SUBMISSION", submission_id=uid, version=number).status_code, 409)
        self.assertEqual(self.resolve("APPROVE_SUBMISSION", submission_id=revision["id"], version=2).status_code, 200)
        self.contract.refresh_from_db()
        self.assertEqual((self.contract.status, self.contract.job.status), ("COMPLETED", "COMPLETED"))
        self.assertEqual(SubmissionReview.objects.filter(reviewer=self.mod).count(), 2)
        self.assertEqual(self.contract.activities.get(kind="COMPLETED").actor, self.mod)
        self.assertIn("Findings: 0", self.audit())

    def test_moderator_cancel_preserves_parallel_approved_work_and_rejects_cross_contract(self):
        original = self.milestone
        pending = self.post(self.owner, self.base + "cancellations/", {"reason": "Stop"}).data
        self.job = self.make_job()
        self.bid = self.make_bid(self.first)
        publish_terms(self.bid, {}, [{"scope": "A", "due_day": 1, "amount": 20},
                                     {"scope": "B", "due_day": 2, "amount": self.bid.proposed_amount - 20}])
        self.assertEqual(self.post(self.owner, f"/api/bids/{self.bid.public_id}/accept/",
                                   {"proposal_version_id": str(self.bid.current_version.public_id)}).status_code, 200)
        contract = self.job.contract
        self.base = f"/api/contracts/{contract.public_id}/"
        self.url = self.base + "disputes/"
        first, second = contract.execution_milestones.all()
        path = self.base + f"milestones/{first.public_id}/submissions/"
        self.assertEqual(self.decide(self.submit(path).data, path=path).status_code, 201)
        self.assertEqual(self.post(self.owner, self.url, self.body).status_code, 404)
        self.assertEqual(self.post(self.owner, self.url, {**self.body, "milestone_id": str(second.public_id),
                              "cancellation_request_id": pending["id"]}).status_code, 404)
        self.body = {"reason": "INACTIVITY", "description": "No progress"}
        self.open_case()
        self.start()
        self.assertEqual(self.resolve("CANCEL").status_code, 200)
        contract.refresh_from_db()
        self.assertEqual((contract.status, contract.job.status), ("CANCELLED", "CANCELLED"))
        self.assertEqual(list(contract.execution_milestones.values_list("status", flat=True)),
                         ["APPROVED", "CANCELLED_WITH_CONTRACT"])
        self.assertEqual(original.contract.status, "ACTIVE")
        self.assertFalse(contract.cancellation_requests.exists())
        self.assertEqual(SubmissionReview.objects.count(), 1)
        self.assertIn("Findings: 0", self.audit())

    def test_database_guards_admin_and_corrupt_evidence_audit(self):
        self.open_case()
        dispute = Dispute.objects.get()
        for model in (Dispute, DisputeStatement, DisputeAttachment):
            inspector = admin.site._registry[model]
            self.assertFalse(inspector.has_change_permission(None))
            self.assertFalse(inspector.has_delete_permission(None))
            self.assertFalse(inspector.has_add_permission(None))
            self.assertFalse(inspector.has_view_permission(type("Request", (), {"user": self.second})()))
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.contract.disputes.create(opened_by=self.owner, reason="OTHER", description="Duplicate")
        with self.assertRaises(IntegrityError), transaction.atomic():
            Dispute.objects.update(description="rewrite")
        for actor in (self.second, self.owner):
            with self.assertRaises(IntegrityError), transaction.atomic():
                Dispute.objects.update(status="UNDER_REVIEW", reviewed_by=actor, review_started_at=timezone.now())
        self.api.force_authenticate(self.first)
        result = self.api.post(self.case + "statements/", {"text": "Test", "files": [upload()]}, format="multipart")
        self.assertEqual(result.status_code, 201)
        for model in (Dispute, DisputeStatement, DisputeAttachment):
            with self.assertRaises(IntegrityError), transaction.atomic():
                model.objects.update(public_id=uuid4())
            with self.assertRaises(IntegrityError), transaction.atomic():
                model.objects.all().delete()
        with self.assertRaises(IntegrityError), transaction.atomic():
            DisputeStatement.objects.update(text="rewrite")
        with self.assertRaises(IntegrityError), transaction.atomic():
            DisputeAttachment.objects.update(filename="rewrite")
        dispute.statements.create(author=self.first, text="Incomplete", attachment_count=1)
        self.assertIn("inconsistent dispute statement", self.audit())

    def test_rollback_of_open_evidence_and_resolution(self):
        pending = self.post(self.owner, self.base + "cancellations/", {"reason": "Stop"})
        self.assertEqual(pending.status_code, 201)
        with patch("contracts.disputes.obsolete_pending", side_effect=IntegrityError("test")):
            with self.assertRaises(IntegrityError):
                self.post(self.owner, self.url, self.body)
        self.assertFalse(Dispute.objects.exists())
        self.assertEqual(self.contract.cancellation_requests.get().status, "PENDING")
        self.open_case()
        self.assertEqual(self.submit(files=[upload()]).status_code, 409)
        self.assertFalse(list(self.root.iterdir()))
        with patch.object(ContractActivity, "save", side_effect=IntegrityError("test")):
            with self.assertRaises(IntegrityError):
                self.api.post(self.case + "statements/", {"text": "Proof", "files": [upload()]}, format="multipart")
        self.assertFalse(list(self.root.iterdir()))
        self.assertFalse(DisputeStatement.objects.exists())
        self.start()
        with patch.object(Contract, "save", side_effect=IntegrityError("test")):
            with self.assertRaises(IntegrityError):
                self.resolve("CANCEL")
        self.assertEqual(Dispute.objects.get().status, "UNDER_REVIEW")
        self.assertFalse(ContractActivity.objects.filter(kind="DISPUTE_RESOLVED").exists())
        self.contract.refresh_from_db()
        self.assertEqual((self.contract.status, self.contract.job.status), ("ACTIVE", "IN_PROGRESS"))
        self.assertIn("Findings: 0", self.audit())


class ConcurrentDisputes(DisputeFixtures, TransactionTestCase):
    def race(self, *requests):
        self.assertEqual(connection.vendor, "postgresql")
        ready = Barrier(2, timeout=20)

        def compete(args):
            actor, url, data = args

            def synchronize(execute, sql, params, many, ctx):
                if "FOR UPDATE" in sql.upper():
                    ready.wait()
                return execute(sql, params, many, ctx)

            try:
                api = APIClient()
                api.force_authenticate(actor)
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_backend_pid()")
                    pid, = cursor.fetchone()
                with connection.execute_wrapper(synchronize):
                    response = api.post(url, data, format="json")
                return response.status_code, pid
            finally:
                connections.close_all()

        with ThreadPoolExecutor(2) as pool:
            codes, pids = zip(*pool.map(compete, requests))
        self.assertNotEqual(*pids)
        self.assertEqual(codes.count(409), 1)
        self.assertIn("Findings: 0", self.audit())
        self.contract.refresh_from_db()
        return codes

    def test_duplicate_open(self):
        codes = self.race((self.first, self.url, self.body), (self.owner, self.url, self.body))
        self.assertCountEqual(codes, [201, 409])
        self.assertEqual(Dispute.objects.count(), 1)

    def test_final_approval_against_dispute(self):
        item = self.submit().data
        codes = self.race((self.first, self.url, self.body),
                          (self.owner, self.path + item["id"] + "/review/", {"decision": "APPROVE", "version": 1}))
        self.assertCountEqual(codes, [201, 409])
        self.assertEqual(self.contract.status, "ACTIVE" if codes[0] == 201 else "COMPLETED")
        self.assertEqual(Dispute.objects.exists(), codes[0] == 201)

    def test_cancellation_against_dispute(self):
        pending = self.post(self.first, self.base + "cancellations/", {"reason": "Stop"}).data
        path = self.base + "cancellations/" + pending["id"] + "/respond/"
        codes = self.race((self.first, self.url, self.body), (self.owner, path, {"decision": "APPROVE"}))
        self.assertIn(codes, [(201, 409), (409, 200)])
        self.assertEqual(self.contract.status, "ACTIVE" if codes[0] == 201 else "CANCELLED")
        self.assertEqual(self.contract.cancellation_requests.get().status, "OBSOLETE" if codes[0] == 201 else "APPROVED")

    def test_competing_moderators(self):
        self.open_case()
        self.start()
        self.second.user_permissions.add(self.grant)
        path = self.case + "resolve/"
        codes = self.race((self.mod, path, {"resolution": "RESUME", "explanation": "Continue"}),
                          (self.second, path, {"resolution": "CANCEL", "explanation": "Stop"}))
        self.assertCountEqual(codes, [200, 409])
        self.assertEqual(self.contract.status, "ACTIVE" if codes[0] == 200 else "CANCELLED")
        self.assertEqual(ContractActivity.objects.filter(kind="DISPUTE_RESOLVED").count(), 1)

    def test_evidence_against_resolution(self):
        self.open_case()
        self.start()
        codes = self.race((self.first, self.case + "statements/", {"text": "More evidence"}),
                          (self.mod, self.case + "resolve/", {"resolution": "RESUME", "explanation": "Continue"}))
        self.assertIn(codes, [(201, 409), (409, 200)])
        self.assertEqual(Dispute.objects.get().status, "UNDER_REVIEW" if codes[0] == 201 else "RESOLVED")
        self.assertEqual(DisputeStatement.objects.exists(), codes[0] == 201)
