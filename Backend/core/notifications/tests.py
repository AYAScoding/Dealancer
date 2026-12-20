import smtplib
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from io import StringIO
from unittest.mock import patch
from uuid import UUID, uuid4

from django.core import mail
from django.core.management import call_command
from django.db import IntegrityError, connection, connections, transaction
from django.test import TestCase, TransactionTestCase, override_settings
from django.utils import timezone

from contracts.test_disputes import DisputeFixtures
from jobs.models import Bid, Contract, Job
from jobs.services import accept_bid
from jobs.test_negotiations import NegotiationFlow
from jobs.tests import MarketplaceFixtures

from .events import record
from .models import DeliveryState, EmailOutbox, Event, MAX_ATTEMPTS, Notification
from .outbox import claim_next, deliver, finalize, recover_expired
from .tasks import drain_email_outbox


HISTORY = "/api/notifications/"


class NotificationAssertions:
    def assert_event(self, event, *recipients, emails=False, **filters):
        rows = Notification.objects.filter(event_type=event, **filters)
        self.assertCountEqual(rows.values_list("recipient_id", flat=True), [user.pk for user in recipients])
        self.assertCountEqual(
            EmailOutbox.objects.filter(notification__in=rows).values_list("to_email", flat=True),
            [user.email for user in recipients] if emails else [],
        )


class NotificationTests(NotificationAssertions, NegotiationFlow, TestCase):
    def test_recipient_history_counts_and_foreign_uuid(self):
        self.assertEqual(self.hire().status_code, 200)
        self.api.force_authenticate(self.first)
        history = self.api.get(HISTORY)
        self.assertIn("no-store", history.headers["Cache-Control"])
        item, = history.data["results"]
        self.assertEqual(UUID(item["id"]).version, 4)
        self.assertEqual(item["target"]["bid_id"], str(self.bid.public_id))
        self.assertEqual(item["target"]["contract_id"], str(Contract.objects.get().public_id))
        self.assertEqual(set(item), {"id", "event_type", "title", "summary", "created_at", "read_at", "target"})
        foreign = Notification.objects.get(recipient=self.second)
        self.assertEqual(self.api.post(HISTORY + f"{foreign.public_id}/read/").status_code, 404)
        self.assertEqual(self.api.get(HISTORY + "unread/").data, {"unread_count": 1})
        path = HISTORY + item["id"] + "/read/"
        first = self.api.post(path)
        self.assertEqual(first.status_code, 200)
        self.assertIsNotNone(first.data["read_at"])
        self.assertEqual(self.api.post(path).data, first.data)
        self.assertEqual(self.api.get(HISTORY + "unread/").data, {"unread_count": 0})
        self.assertEqual(self.api.get(HISTORY, {"unread": "true"}).data["count"], 0)
        self.assertEqual(self.api.get(HISTORY, {"unread": "invalid"}).status_code, 400)
        foreign.refresh_from_db()
        self.assertIsNone(foreign.read_at)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Notification.objects.filter(public_id=item["id"]).update(public_id=uuid4())
        self.api.force_authenticate(None)
        self.assertEqual(self.api.get(HISTORY).status_code, 401)

    def test_proposal_submission_and_paginated_inbox(self):
        self.api.force_authenticate(self.first)
        jobs = [self.make_job() for _ in range(21)]
        for job in jobs:
            result = self.api.post("/api/bids/", {"job": job.public_id, "estimated_days": 2,
                                                 "proposed_amount": 40, "cover_letter": "Offer"})
            self.assertEqual(result.status_code, 201)
        self.assertEqual(self.api.get(HISTORY).data["count"], 0)
        self.api.force_authenticate(self.owner)
        first = self.api.get(HISTORY).data
        second = self.api.get(HISTORY, {"page": 2}).data
        self.assertEqual((first["count"], len(first["results"]), len(second["results"])), (21, 20, 1))
        self.assertCountEqual(
            [row["target"]["bid_id"] for row in first["results"] + second["results"]],
            [str(bid.public_id) for bid in Bid.objects.filter(job__in=jobs)],
        )
        self.assertFalse(EmailOutbox.objects.exists())

    def test_hiring_preserves_legacy_rejection_recipients_and_deduplicates(self):
        earlier = self.account("earlier", "FREELANCER")
        rejected = self.make_bid(earlier)
        rejected.status = Bid.Status.REJECTED
        rejected.save(update_fields=["status"])
        withdrawn = self.make_bid(self.account("withdrawn", "FREELANCER"))
        withdrawn.status = Bid.Status.WITHDRAWN
        withdrawn.save(update_fields=["status"])
        self.assertEqual(self.hire().status_code, 200)
        contract = Contract.objects.get()
        record(Event.HIRED, f"bid:{self.bid.public_id}:hired", self.bid, (self.first,), contract=contract)
        self.assert_event(Event.HIRED, self.first, emails=True)
        self.assert_event(Event.PROPOSAL_REJECTED_BY_HIRE, self.second, earlier, emails=True)
        self.assertEqual(EmailOutbox.objects.count(), 3)
        self.assertFalse(Notification.objects.filter(recipient=self.owner).exists())

    def test_notification_insertion_failure_rolls_back_marketplace_and_outbox(self):
        original = EmailOutbox.objects.create

        def fail_second(**kwargs):
            if kwargs["notification"].event_type == Event.PROPOSAL_REJECTED_BY_HIRE:
                raise IntegrityError("synthetic outbox failure")
            return original(**kwargs)

        with patch.object(EmailOutbox.objects, "create", side_effect=fail_second), self.assertRaises(IntegrityError):
            accept_bid(self.owner, self.job.pk, self.bid.pk)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, Job.Status.OPEN)
        self.assertEqual(self.job.bids.filter(status=Bid.Status.PENDING).count(), 2)
        self.assertFalse(Contract.objects.exists())
        self.assertFalse(Notification.objects.exists())
        self.assertFalse(EmailOutbox.objects.exists())

    def test_negotiation_events_and_followup_use_exact_rounds(self):
        rid = self.start().data["id"]
        counter = self.respond(rid, "COUNTER", terms=self.terms())
        version = counter.data["response_version"]["id"]
        follow = self.review(rid, version, "REQUEST_CHANGES", comment="Revise the schedule.").data["id"]
        self.bid.refresh_from_db()
        self.assertEqual(self.respond(follow, "ACCEPT").status_code, 200)
        third = self.start(previous_round_id=follow).data["id"]
        self.assertEqual(self.respond(third, "DECLINE").status_code, 200)
        for decision, event in (("AGREE", Event.COUNTEROFFER_AGREED), ("DECLINE", Event.COUNTEROFFER_DECLINED)):
            third = self.start(previous_round_id=third).data["id"]
            terms = {**self.terms(), "cover_letter": f"New counter for {decision}"}
            version = self.respond(third, "COUNTER", terms=terms).data["response_version"]["id"]
            self.assertEqual(self.review(third, version, decision).status_code, 200)
            self.bid.refresh_from_db()
            self.assert_event(event, self.first, negotiation__public_id=third)
        self.assert_event(Event.NEGOTIATION_REQUESTED, self.first, negotiation__public_id=follow)
        self.assert_event(Event.NEGOTIATION_COUNTERED, self.owner, negotiation__public_id=rid)
        self.assert_event(Event.NEGOTIATION_ACCEPTED, self.owner)
        self.assert_event(Event.NEGOTIATION_DECLINED, self.owner)
        self.assertFalse(EmailOutbox.objects.exists())

    def test_chat_does_not_create_notification(self):
        self.owner.is_verified = self.first.is_verified = True
        self.owner.save(update_fields=["is_verified"])
        self.first.save(update_fields=["is_verified"])
        response = self.api.post(f"/api/bids/{self.bid.public_id}/conversation/",
                                 {"body": "Synthetic private chat", "client_message_id": uuid4()})
        self.assertEqual(response.status_code, 201, response.data)
        self.assertFalse(Notification.objects.exists())
        self.assertFalse(EmailOutbox.objects.exists())


class ContractNotificationTests(NotificationAssertions, DisputeFixtures, TestCase):
    def cancellation(self, actor):
        result = self.post(actor, self.base + "cancellations/", {"reason": "sensitive reason"})
        self.assertEqual(result.status_code, 201, result.data)
        return self.base + "cancellations/" + result.data["id"] + "/"

    def test_cancel_requests_and_responses(self):
        request = self.cancellation(self.first)
        self.assertEqual(self.post(self.first, request + "withdraw/").status_code, 200)
        request = self.cancellation(self.owner)
        self.assertEqual(self.post(self.first, request + "respond/", {"decision": "DECLINE"}).status_code, 200)
        request = self.cancellation(self.first)
        self.assertEqual(self.post(self.owner, request + "respond/", {"decision": "APPROVE"}).status_code, 200)
        self.assert_event(Event.CANCELLATION_REQUESTED, self.owner, self.owner, self.first, emails=True)
        self.assert_event(Event.CANCELLATION_WITHDRAWN, self.owner)
        self.assert_event(Event.CANCELLATION_DECLINED, self.owner)
        self.assert_event(Event.CONTRACT_CANCELLED, self.owner, self.first, emails=True,
                          cancellation_request__status="APPROVED")
        self.assertFalse(EmailOutbox.objects.filter(body__icontains="sensitive reason").exists())

    def test_delivery_review_and_normal_closure(self):
        delivery = self.submit().data
        self.assertEqual(self.decide(delivery, "REQUEST_REVISION", comment="Private notes").status_code, 201)
        newer = self.submit(previous_submission_id=delivery["id"]).data
        self.assertEqual(self.decide(newer).status_code, 201)
        self.assert_event(Event.MILESTONE_SUBMITTED, self.owner)
        self.assert_event(Event.MILESTONE_RESUBMITTED, self.owner)
        self.assert_event(Event.MILESTONE_REVISION_REQUESTED, self.first)
        self.assert_event(Event.MILESTONE_APPROVED, self.first)
        self.assert_event(Event.CONTRACT_COMPLETED, self.owner, self.first, emails=True)

    def test_dispute_activity_and_nonclosing_resolution(self):
        case = self.open_case()
        self.start()
        result = self.post(self.first, self.case + "statements/", {"text": "private statement"})
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(self.resolve(latest_statement_id=result.data["id"]).status_code, 200)
        targets = {"dispute__public_id": case["id"]}
        self.assert_event(Event.DISPUTE_OPENED, self.first, emails=True, **targets)
        self.assert_event(Event.DISPUTE_UNDER_REVIEW, self.first, self.owner, **targets)
        self.assert_event(Event.DISPUTE_EVIDENCE_ADDED, self.owner, **targets)
        self.assert_event(Event.DISPUTE_RESOLVED, self.first, self.owner, emails=True, **targets)
        self.assertFalse(Notification.objects.filter(recipient=self.mod).exists())
        self.assertFalse(EmailOutbox.objects.filter(body__icontains="private statement").exists())

    def assert_consolidation(self, closure):
        self.assert_event(Event.DISPUTE_RESOLVED, self.first, self.owner)
        self.assert_event(closure, self.first, self.owner, emails=True, dispute__isnull=False)
        subjects = EmailOutbox.objects.filter(notification__event_type=closure).values_list("subject", flat=True)
        self.assertTrue(all(subject.startswith("Dispute resolved and ") for subject in subjects))

    def test_dispute_cancellation_consolidates_email(self):
        self.open_case()
        self.start()
        self.assertEqual(self.resolve("CANCEL").status_code, 200)
        self.assert_consolidation(Event.CONTRACT_CANCELLED)

    def test_dispute_final_approval_consolidates_email(self):
        submission = self.submit().data
        self.open_case()
        self.start()
        self.assertEqual(self.resolve("APPROVE_SUBMISSION", submission_id=submission["id"], version=1).status_code, 200)
        self.assert_event(Event.MILESTONE_APPROVED, self.first)
        self.assert_consolidation(Event.CONTRACT_COMPLETED)


@override_settings(EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
class OutboxTests(MarketplaceFixtures, TransactionTestCase):
    def setUp(self):
        super().setUp()
        with patch("celery.app.task.Task.apply_async", side_effect=RuntimeError("broker offline")) as publish:
            self.assertEqual(self.hire().status_code, 200)
        publish.assert_not_called()

    def test_parallel_worker_skips_locked_ready_row(self):
        self.assertEqual(connection.vendor, "postgresql")
        first = EmailOutbox.objects.order_by("next_attempt_at", "id").first()

        def worker():
            try:
                return claim_next()
            finally:
                connections.close_all()

        with ThreadPoolExecutor(1) as pool, transaction.atomic():
            EmailOutbox.objects.select_for_update().get(pk=first.pk)
            claimed = pool.submit(worker).result(timeout=10)
            self.assertNotEqual(claimed.pk, first.pk)
        second = claim_next()
        self.assertEqual(second.pk, first.pk)
        self.assertNotEqual(claimed.claim_token, second.claim_token)
        self.assertIsNone(claim_next())

    def test_expired_lease_is_recovered_and_old_token_cannot_finalize(self):
        claim = claim_next()
        past = timezone.now() - timedelta(seconds=1)
        EmailOutbox.objects.filter(pk=claim.pk).update(lease_expires_at=past)
        recover_expired()
        row = EmailOutbox.objects.get(pk=claim.pk)
        self.assertEqual((row.state, row.attempts, row.claim_token, row.last_error_code),
                         (DeliveryState.RETRY, 1, None, "lease_expired"))
        self.assertGreater(row.next_attempt_at, timezone.now())
        EmailOutbox.objects.exclude(pk=row.pk).update(next_attempt_at=timezone.now() + timedelta(hours=1))
        EmailOutbox.objects.filter(pk=row.pk).update(next_attempt_at=past)
        again = claim_next()
        self.assertEqual(again.pk, row.pk)
        self.assertNotEqual(again.claim_token, claim.claim_token)
        self.assertEqual(finalize(claim), 0)
        self.assertEqual(finalize(again), 1)

    def test_transient_retry_and_permanent_failure_are_sanitized(self):
        first = claim_next()
        with patch("notifications.outbox.EmailMessage.send", side_effect=smtplib.SMTPDataError(451, b"private detail")):
            deliver(first)
        row = EmailOutbox.objects.get(pk=first.pk)
        self.assertEqual((row.state, row.last_error_code), (DeliveryState.RETRY, "smtp_rejected"))
        self.assertGreater(row.next_attempt_at, timezone.now())
        second = claim_next()
        with patch("notifications.outbox.EmailMessage.send",
                   side_effect=smtplib.SMTPRecipientsRefused({"private@example.invalid": (550, b"private detail")})):
            deliver(second)
        failed = EmailOutbox.objects.get(pk=second.pk)
        self.assertEqual((failed.state, failed.last_error_code, failed.next_attempt_at),
                         (DeliveryState.FAILED, "recipient_refused", None))
        out = StringIO()
        call_command("email_outbox_status", stdout=out)
        self.assertIn("FAILED: 1", out.getvalue())
        self.assertNotIn("private", out.getvalue())
        self.assertNotIn(failed.to_email, out.getvalue())

    def test_retry_exhaustion(self):
        row = claim_next()
        EmailOutbox.objects.filter(pk=row.pk).update(attempts=MAX_ATTEMPTS)
        row.refresh_from_db()
        with patch("notifications.outbox.EmailMessage.send", side_effect=TimeoutError):
            deliver(row)
        row.refresh_from_db()
        self.assertEqual((row.state, row.attempts, row.last_error_code, row.next_attempt_at),
                         (DeliveryState.FAILED, MAX_ATTEMPTS, "transport_error", None))

    def test_committed_intent_can_drain_without_redis_and_is_not_sent_twice(self):
        self.assertEqual(EmailOutbox.objects.filter(state=DeliveryState.PENDING).count(), 2)
        self.first.email = "changed@example.invalid"
        self.first.save(update_fields=["email"])
        drain_email_outbox.run()
        drain_email_outbox.run()
        self.assertCountEqual([message.to for message in mail.outbox], [["first@example.invalid"], [self.second.email]])
        self.assertEqual(EmailOutbox.objects.filter(state=DeliveryState.SENT, sent_at__isnull=False).count(), 2)

    def test_worker_does_not_drain_inside_an_open_transaction(self):
        with transaction.atomic(), self.assertRaises(RuntimeError):
            drain_email_outbox.run()
        self.assertEqual(EmailOutbox.objects.filter(state=DeliveryState.PENDING).count(), 2)
