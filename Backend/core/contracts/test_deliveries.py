from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from io import BytesIO, StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from unittest.mock import patch
from uuid import UUID, uuid4

from django.conf import settings
from django.contrib import admin
from django.core.files.base import ContentFile
from django.core.files.storage import storages
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.db import IntegrityError, connection, connections, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from PIL import Image
from rest_framework.test import APIClient

from jobs.models import Contract
from jobs.proposals import publish_terms
from jobs.tests import MarketplaceFixtures
from .models import ContractActivity, Submission, SubmissionAttachment, SubmissionReview


def upload(name="draft.txt", content=b"Work in progress"):
    return SimpleUploadedFile(name, content, content_type="application/octet-stream")


class DeliveryFixtures(MarketplaceFixtures):
    def setUp(self):
        super().setUp()
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        storage = {**settings.STORAGES, "deliveries": {
            "BACKEND": "contracts.storage.PrivateStorage", "OPTIONS": {"location": self.root}}}
        override = override_settings(STORAGES=storage)
        override.enable()
        self.addCleanup(override.disable)
        with patch("jobs.services.send_hiring_emails.delay"):
            self.assertEqual(self.hire().status_code, 200)
        self.contract = Contract.objects.get()
        self.milestone = self.contract.execution_milestones.get()
        self.base = f"/api/contracts/{self.contract.public_id}/"
        self.path = self.base + f"milestones/{self.milestone.public_id}/submissions/"

    def submit(self, path=None, **data):
        self.api.force_authenticate(self.first)
        return self.api.post(path or self.path, {"description": "Work", **data},
                             format="multipart" if "files" in data else "json")

    def decide(self, submission, decision="APPROVE", path=None, **data):
        self.api.force_authenticate(self.owner)
        return self.api.post((path or self.path) + submission["id"] + "/review/",
                             {"decision": decision, "version": submission["version"], **data}, format="json")


class DeliveryTests(DeliveryFixtures, TestCase):
    def audit(self, command="audit_marketplace"):
        out = StringIO()
        call_command(command, stdout=out)
        return out.getvalue()

    def test_revision_history_exact_version_and_final_approval(self):
        first = self.submit(links=["https://example.org/demo"])
        self.assertEqual(first.status_code, 201, first.data)
        self.assertEqual(first.data["version"], 1)
        self.assertEqual(self.submit().status_code, 409)
        self.assertEqual(self.decide(first.data, "REQUEST_REVISION", comment=" ").status_code, 400)
        previous = first.data
        for number in range(2, 5):
            self.assertEqual(self.decide(previous, "REQUEST_REVISION", comment="Adjust layout").status_code, 201)
            self.assertEqual(self.submit().status_code, 409)
            self.assertEqual(self.submit(previous_submission_id=str(uuid4())).status_code, 409)
            current = self.submit(previous_submission_id=previous["id"], description=f"Draft {number}")
            self.assertEqual(current.status_code, 201, current.data)
            self.assertEqual(current.data["version"], number)
            self.assertEqual(self.decide(previous).status_code, 409)
            self.assertEqual(self.decide(current.data, version=number - 1).status_code, 409)
            previous = current.data
        self.assertEqual(self.decide(previous).status_code, 201)
        self.assertEqual(self.decide(previous).status_code, 409)
        self.contract.refresh_from_db()
        self.assertEqual((self.contract.status, self.contract.job.status), ("COMPLETED", "COMPLETED"))
        self.milestone.refresh_from_db()
        self.assertEqual(self.milestone.status, "APPROVED")
        history = self.api.get(self.path).json()["results"]
        self.assertEqual([x["version"] for x in history], [4, 3, 2, 1])
        self.assertEqual(history[-1]["review"]["comment"], "Adjust layout")
        self.assertEqual(history[-1]["links"], ["https://example.org/demo"])
        events = self.api.get(self.base + "activity/").json()["results"]
        self.assertEqual([item["kind"] for item in events[:3]], ["COMPLETED", "APPROVED", "RESUBMITTED"])
        self.assertEqual(events[1]["submission_id"], previous["id"])
        self.assertEqual(events[1]["milestone_id"], str(self.milestone.public_id))
        self.assertEqual(self.api.patch(self.base + "cancel/").status_code, 409)
        self.assertIn("Findings: 0", self.audit())

    def parallel_contract(self):
        self.job = self.make_job()
        bid = self.make_bid(self.first)
        publish_terms(bid, {}, [{"scope": "A", "due_day": 1, "amount": 20},
                                {"scope": "B", "due_day": 2, "amount": bid.proposed_amount - 20}])
        self.api.force_authenticate(self.owner)
        result = self.api.post(f"/api/bids/{bid.public_id}/accept/", {"proposal_version_id": bid.current_version.public_id})
        self.assertEqual(result.status_code, 200, result.data)
        contract = self.job.contract
        base = f"/api/contracts/{contract.public_id}/"
        paths = [base + f"milestones/{m.public_id}/submissions/" for m in contract.execution_milestones.all()]
        return contract, base, paths

    def test_parallel_approvals_and_late_submission(self):
        contract, base, paths = self.parallel_contract()
        later = contract.created_at + timedelta(days=4)
        with patch("django.utils.timezone.now", return_value=later):
            for index, path in enumerate(reversed(paths)):
                item = self.submit(path)
                self.assertEqual(item.status_code, 201)
                self.assertEqual(self.api.get(path.removesuffix("submissions/")).json()["deadline_state"], "OVERDUE")
                self.assertEqual(self.decide(item.data, path=path).status_code, 201)
                contract.refresh_from_db()
                self.assertEqual(contract.status, "ACTIVE" if index == 0 else "COMPLETED")
                self.assertIn("Findings: 0", self.audit())
        self.assertEqual(contract.job.status, "COMPLETED")

    def test_cancellation_keeps_approval_and_closes_outstanding_work(self):
        contract, base, paths = self.parallel_contract()
        one, two = [self.submit(path).data for path in paths]
        self.assertEqual(self.decide(one, path=paths[0]).status_code, 201)
        pending = self.api.post(base + "cancellations/", {"reason": "Scope changed"})
        self.assertEqual(pending.status_code, 201)
        self.api.force_authenticate(self.first)
        response = self.api.post(base + f"cancellations/{pending.data['id']}/respond/", {"decision": "APPROVE"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.api.get(paths[1]).data["results"][0]["id"], two["id"])
        result = self.api.get(base + "milestones/").json()
        self.assertEqual([item["deadline_state"] for item in result["results"]], ["CLOSED"] * 2)
        self.assertEqual(self.decide(two, path=paths[1]).status_code, 409)
        self.assertEqual(self.submit(paths[1]).status_code, 409)
        self.assertEqual(list(contract.execution_milestones.values_list("status", flat=True)),
                         ["APPROVED", "CANCELLED_WITH_CONTRACT"])
        self.assertEqual(SubmissionReview.objects.count(), 1)
        self.assertIn("Findings: 0", self.audit())

    def test_private_files_known_uuids_and_cross_parent_access(self):
        result = self.submit(files=[upload()], links=["https://example.org/work"])
        self.assertEqual(result.status_code, 201, result.data)
        sub = result.json()
        attachment, = sub["attachments"]
        self.assertEqual(UUID(attachment["id"]).version, 4)
        detail = self.path + sub["id"] + "/"
        download = detail + f"attachments/{attachment['id']}/download/"
        key = SubmissionAttachment.objects.get().storage_key
        self.assertNotIn(key, str(sub))
        self.assertNotIn("storage_key", str(sub))
        self.assertNotIn("draft", key)
        self.assertFalse((Path(settings.MEDIA_ROOT) / key).exists())
        with self.assertRaises(NotImplementedError):
            storages["deliveries"].url(key)
        for actor in (self.first, self.owner):
            self.api.force_authenticate(actor)
            response = self.api.get(download)
            self.assertEqual(b"".join(response.streaming_content), b"Work in progress")
            self.assertIn("attachment", response["Content-Disposition"])
            self.assertEqual(response["Content-Type"], "application/octet-stream")
            self.assertIn("no-store", response["Cache-Control"])
            self.assertEqual(self.api.get(detail).json()["links"], ["https://example.org/work"])
        for actor in (self.second, self.account("outsider", "CLIENT")):
            self.api.force_authenticate(actor)
            for path in (self.path, detail, download, self.base + "activity/"):
                self.assertEqual(self.api.get(path).status_code, 404)
            self.assertEqual(self.api.post(self.path, {"description": "Work"}).status_code, 404)
            self.assertEqual(self.api.post(detail + "review/", {"version": 1, "decision": "APPROVE"}).status_code, 404)
        self.api.force_authenticate(None)
        self.assertEqual(self.api.get(download).status_code, 401)
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.post(self.path, {"description": "Work"}).status_code, 403)
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.post(detail + "review/", {"decision": "APPROVE", "version": 1}).status_code, 403)
        _, base, paths = self.parallel_contract()
        self.assertEqual(self.api.get(download.replace(self.base, base)).status_code, 404)
        self.assertEqual(self.decide(sub, path=paths[0]).status_code, 404)
        other = self.submit(paths[0], files=[upload()]).json()
        self.assertEqual(self.api.get(download.replace(detail, paths[0] + other["id"] + "/")).status_code, 404)
        self.assertFalse(SubmissionReview.objects.exists())
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.contract.activities.create(actor=self.first, kind="SUBMITTED",
                                            submission=Submission.objects.get(public_id=other["id"]))

    def test_invalid_uploads_links_and_limits(self):
        for link in ("file:///tmp/work", "javascript:void(0)", "https://user@example.org/path", "not a URL"):
            self.assertEqual(self.submit(links=[link]).status_code, 400)
        for files in ([upload("x.exe")], [upload("x.pdf")], [upload("x.png")], [upload("x.txt", b"\x00")],
                      [upload() for _ in range(6)]):
            self.assertEqual(self.submit(files=files).status_code, 400)
        with override_settings(SUBMISSION_MAX_FILE_BYTES=3):
            self.assertEqual(self.submit(files=[upload()]).status_code, 400)
        with override_settings(SUBMISSION_FILE_TYPES=["png"]):
            self.assertEqual(self.submit(files=[upload()]).status_code, 400)
        self.assertEqual(list(self.root.iterdir()), [])
        image = BytesIO()
        Image.new("RGB", (4, 4)).save(image, format="PNG")
        result = self.submit(files=[upload("demo.png", image.getvalue()), upload()])
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(len(result.data["attachments"]), 2)

    def test_audit_reports_incomplete_delivery_evidence(self):
        # Simulate incomplete historical data written outside the service.
        self.milestone.submissions.create(author=self.first, description="Incomplete", version=1, attachment_count=1)
        findings = self.audit()
        self.assertIn("inconsistent submission", findings)
        self.assertIn("execution milestone differs", findings)

    def test_failed_storage_and_database_cleanup(self):
        storage = storages["deliveries"]
        save = storage.save

        def fail_second(name, content):
            saved = save(name, content)
            if len(list(self.root.iterdir())) == 2:
                raise OSError("Storage failure")
            return saved

        with patch.object(storage, "save", side_effect=fail_second):
            self.assertEqual(self.submit(files=[upload(), upload()]).status_code, 503)
        self.assertEqual(list(self.root.iterdir()), [])
        with patch.object(SubmissionAttachment.objects, "bulk_create", side_effect=IntegrityError("test")):
            with self.assertRaises(IntegrityError):
                self.submit(files=[upload()])
        self.assertFalse(Submission.objects.exists())
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertEqual(self.submit(files=[upload()]).status_code, 201)
        self.assertEqual(self.submit(files=[upload()]).status_code, 409)
        self.assertEqual(len(list(self.root.iterdir())), 1)
        storage.save("unreferenced.txt", ContentFile(b"unused"))
        self.assertIn("Orphans: 1. Missing: 0", self.audit("audit_delivery_files"))
        self.assertTrue(storage.exists("unreferenced.txt"))
        storage.delete(SubmissionAttachment.objects.get().storage_key)
        self.assertIn("Orphans: 1. Missing: 1", self.audit("audit_delivery_files"))

    def test_final_approval_rollback_and_append_only_records(self):
        item = self.submit(files=[upload()]).data
        with patch.object(Contract, "save", side_effect=IntegrityError("test")):
            with self.assertRaises(IntegrityError):
                self.decide(item)
        self.milestone.refresh_from_db()
        self.assertEqual(self.milestone.status, "SUBMITTED")
        self.assertFalse(SubmissionReview.objects.exists())
        self.assertEqual(ContractActivity.objects.count(), 1)
        self.assertEqual(self.decide(item).status_code, 201)
        for model in (Submission, SubmissionAttachment, SubmissionReview, ContractActivity):
            inspector = admin.site._registry[model]
            self.assertFalse(inspector.has_change_permission(None))
            self.assertFalse(inspector.has_delete_permission(None))
            self.assertFalse(inspector.has_add_permission(None))
            with self.assertRaises(IntegrityError), transaction.atomic():
                model.objects.filter(pk=model.objects.first().pk).update(public_id=uuid4())
        with self.assertRaises(IntegrityError), transaction.atomic():
            Submission.objects.update(description="rewrite")
        with self.assertRaises(IntegrityError), transaction.atomic():
            ContractActivity.objects.all().delete()
        self.assertIn("Findings: 0", self.audit())


class ConcurrentDeliveryTests(DeliveryFixtures, TransactionTestCase):
    def race(self, cancel=False, submitting=False, requesting=False):
        self.assertEqual(connection.vendor, "postgresql")
        submission = None if submitting or requesting else self.submit().json()
        if cancel:
            pending = self.api.post(self.base + "cancellations/", {"reason": "Stop"})
            self.assertEqual(pending.status_code, 201)
            respond_url = self.base + f"cancellations/{pending.data['id']}/respond/"
        ready = Barrier(2, timeout=15)

        def compete(index):
            def synchronize(execute, sql, params, many, ctx):
                if "FOR UPDATE" in sql.upper():
                    ready.wait()
                return execute(sql, params, many, ctx)
            try:
                api = APIClient()
                api.force_authenticate(self.first if submitting or (requesting and index) else self.owner)
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_backend_pid()")
                    pid, = cursor.fetchone()
                with connection.execute_wrapper(synchronize):
                    if submitting:
                        response = api.post(self.path, {"description": "Work", "files": [upload()]}, format="multipart")
                    elif requesting:
                        response = api.post(self.base + "cancellations/", {"reason": "Stop"})
                    elif cancel and index:
                        response = api.post(respond_url, {"decision": "APPROVE"})
                    else:
                        response = api.post(self.path + submission["id"] + "/review/", {
                            "version": 1, "decision": "REQUEST_REVISION" if index else "APPROVE", "comment": "Review"})
                return response.status_code, pid
            finally:
                connections.close_all()

        with ThreadPoolExecutor(2) as pool:
            codes, pids = zip(*pool.map(compete, range(2)))
        self.assertNotEqual(*pids)
        self.assertEqual(codes.count(409), 1)
        self.contract.refresh_from_db()
        return codes

    def test_concurrent_submissions_discard_the_losing_file(self):
        self.assertCountEqual(self.race(submitting=True), [201, 409])
        self.assertEqual(Submission.objects.get().version, 1)
        self.assertEqual([path.name for path in self.root.iterdir()], [SubmissionAttachment.objects.get().storage_key])

    def test_competing_reviews(self):
        self.assertCountEqual(self.race(), [201, 409])
        self.assertEqual(SubmissionReview.objects.count(), 1)
        self.assertEqual(ContractActivity.objects.filter(kind__in=["APPROVED", "REVISION_REQUESTED"]).count(), 1)

    def test_final_approval_versus_cancel(self):
        codes = self.race(cancel=True)
        self.assertIn(codes, [(201, 409), (409, 200)])
        self.assertEqual(self.contract.status, "COMPLETED" if codes[0] == 201 else "CANCELLED")
        self.assertEqual(SubmissionReview.objects.count(), int(codes[0] == 201))
        self.assertEqual(self.contract.cancellation_requests.get().status,
                         "OBSOLETE" if codes[0] == 201 else "APPROVED")
        self.assertEqual(self.contract.job.status, self.contract.status)

    def test_concurrent_cancellation_requests(self):
        self.assertCountEqual(self.race(requesting=True), [201, 409])
        self.assertEqual(self.contract.cancellation_requests.get().status, "PENDING")
        self.assertEqual(self.contract.activities.get().kind, "CANCELLATION_REQUESTED")
