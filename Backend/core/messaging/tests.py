from concurrent.futures import ThreadPoolExecutor
import json
from threading import Event
from unittest.mock import patch
from urllib.parse import urljoin, urlsplit
from uuid import UUID, uuid1, uuid4

from django.db import IntegrityError, connections, transaction
from django.db.models import QuerySet
from django.test import TestCase, TransactionTestCase
from rest_framework.test import APIClient

from jobs.models import Contract, Job
from jobs.services import lock_job
from jobs.tests import MarketplaceFixtures
from .models import Conversation, Message


INBOX = "/api/conversations/"
UNREAD = "/api/messaging/unread/"


def bid_path(bid):
    return f"/api/bids/{bid.public_id}/conversation/"


def payload(body="Hello", key=None):
    return {"body": body, "client_message_id": str(key or uuid4())}


class MessagingFixtures(MarketplaceFixtures):
    def account(self, name, role):
        user = super().account(name, role)
        user.first_name = name.capitalize()
        user.last_name = "Example"
        user.is_verified = True
        user.save(update_fields=["first_name", "last_name", "is_verified"])
        return user

    def start(self, body=None, bid=None):
        result = self.api.post(bid_path(bid or self.bid), body or payload(), format="json")
        self.assertEqual(result.status_code, 201, result.data)
        return f'{INBOX}{result.data["conversation"]["id"]}/', result.data["message"]

    def hire_contract(self):
        result = self.hire()
        self.assertEqual(result.status_code, 200)
        return Contract.objects.get(job=self.job)

    def send(self, url, body=None):
        return self.api.post(url + "messages/", body or payload(), format="json")

    def read(self, url, message_id):
        return self.api.post(url + "read/", {"through_message_id": message_id}, format="json")

    def check_unread(self, messages, conversations):
        self.assertEqual(self.api.get(UNREAD).data,
                         {"unread_messages": messages, "unread_conversations": conversations})

    def prepare_final_review(self):
        contract = self.hire_contract()
        milestone = contract.execution_milestones.get()
        self.api.force_authenticate(self.first)
        path = f"/api/contracts/{contract.public_id}/milestones/{milestone.public_id}/submissions/"
        result = self.api.post(path, {"description": "Work done"}, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        return contract, path + result.data["id"] + "/review/"


class MessagingTests(MessagingFixtures, TestCase):
    def test_counterpart_photo_is_scoped_and_nullable(self):
        url, _ = self.start()
        for actor, other, profile, photo in (
            (self.owner, self.first, self.first.freelancer_profile, "freelancer_photos/freelancer.jpg"),
            (self.first, self.owner, self.owner.client_profile, "client_photos/client.jpg"),
        ):
            with self.subTest(role=actor.role):
                self.api.force_authenticate(actor)
                expected = {"id": str(other.pk), "display_name": other.get_full_name(), "photo_url": None}
                self.assertEqual(self.api.get(url).data["counterpart"], expected)
                profile.photo = photo
                profile.save(update_fields=["photo"])
                expected["photo_url"] = urljoin("http://testserver/", profile.photo.url)
                for path in (url, bid_path(self.bid)):
                    self.assertEqual(self.api.get(path).data["counterpart"], expected)
                self.assertEqual(self.api.get(INBOX).data["results"][0]["counterpart"], expected)
        self.api.force_authenticate(self.second)
        self.assertEqual(self.api.get(url).status_code, 404)
        self.assertEqual(self.api.get(bid_path(self.bid)).status_code, 404)
        self.assertEqual(self.api.get(INBOX).data["results"], [])

    def test_pre_hire_initiation_and_post_hire_continuity(self):
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.get(bid_path(self.bid)).status_code, 404)
        self.assertEqual(self.api.post(bid_path(self.bid), payload(), format="json").status_code, 403)
        self.assertFalse(Conversation.objects.exists())
        self.api.force_authenticate(self.owner)
        url, message = self.start()
        self.assertEqual(UUID(message["id"]).version, 4)
        self.assertEqual(UUID(message["conversation_id"]).version, 4)
        self.assertEqual(message["sender_id"], str(self.owner.pk))
        self.api.force_authenticate(self.first)
        self.assertEqual(self.send(url).status_code, 201)
        self.api.force_authenticate(self.owner)
        contract = self.hire_contract()
        detail = self.api.get(bid_path(self.bid)).data
        self.assertEqual(detail["id"], message["conversation_id"])
        self.assertEqual(detail["contract_id"], str(contract.public_id))
        self.assertTrue(detail["can_send"])

    def test_freelancer_can_initiate_disputed_active_contract(self):
        contract = self.hire_contract()
        base = f"/api/contracts/{contract.public_id}/"
        result = self.api.post(base + "disputes/", {"reason": "OTHER", "description": "Clarify scope"}, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        self.api.force_authenticate(self.first)
        url, _ = self.start()
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.send(url).status_code, 201)

    def test_either_participant_can_initiate_after_hiring(self):
        for starter in (self.owner, self.first):
            with self.subTest(role=starter.role):
                self.job = self.make_job()
                self.bid = self.make_bid(self.first)
                self.api.force_authenticate(self.owner)
                self.hire_contract()
                self.assertEqual(self.api.get(bid_path(self.bid)).status_code, 404)
                self.api.force_authenticate(starter)
                _, message = self.start()
                self.assertEqual(message["sender_id"], str(starter.pk))

    def test_pending_and_approved_cancellation(self):
        contract = self.hire_contract()
        path = f"/api/contracts/{contract.public_id}/cancellations/"
        response = self.api.post(path, {"reason": "Unexpected scheduling conflict"}, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        self.api.force_authenticate(self.first)
        url, _ = self.start()
        self.assertEqual(self.send(url).status_code, 201)
        result = self.api.post(path + response.data["id"] + "/respond/", {"decision": "APPROVE"}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(self.send(url).status_code, 409)
        self.assertFalse(self.api.get(url).data["can_send"])

    def test_rejected_bid_history_after_hiring(self):
        url, _ = self.start(bid=self.rival)
        self.hire_contract()
        self.api.force_authenticate(self.second)
        result = self.api.get(url)
        self.assertEqual(result.status_code, 200)
        self.assertIsNone(result.data["contract_id"])
        self.assertFalse(result.data["can_send"])
        self.assertEqual(self.send(url).status_code, 409)

    def test_withdrawn_and_cancelled_unhired_job(self):
        url, _ = self.start()
        self.api.force_authenticate(self.first)
        result = self.api.patch(f"/api/bids/{self.bid.public_id}/withdraw/")
        self.assertEqual(result.status_code, 200)
        self.assertEqual(self.send(url).status_code, 409)
        self.assertEqual(self.api.get(url + "messages/").status_code, 200)
        self.api.force_authenticate(self.owner)
        rival_url, _ = self.start(bid=self.rival)
        new_bid = self.make_bid(self.account("third", "FREELANCER"))
        result = self.api.patch(f"/api/jobs/{self.job.public_id}/update_status/", {"status": "CANCELLED"}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        new_bid.refresh_from_db()
        self.assertEqual(new_bid.status, "PENDING")
        self.assertEqual(self.api.post(bid_path(new_bid), payload(), format="json").status_code, 409)
        self.assertEqual(self.send(rival_url).status_code, 409)
        self.assertEqual(self.api.get(rival_url + "messages/").status_code, 200)

    def test_idempotency_and_completed_contract_read_only(self):
        first_payload = payload()
        url, first_message = self.start(first_payload)
        replay = self.api.post(bid_path(self.bid), first_payload, format="json")
        self.assertEqual(replay.status_code, 200)
        self.assertEqual(replay.data["message"]["id"], first_message["id"])
        duplicate = self.api.post(bid_path(self.bid), payload(), format="json")
        self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(duplicate.data["conversation_id"], first_message["conversation_id"])
        contract, review = self.prepare_final_review()
        sent_payload = payload("Before completion")
        message = self.send(url, sent_payload)
        self.assertEqual(message.status_code, 201)
        self.assertEqual(self.send(url, sent_payload).status_code, 200)
        self.assertEqual(self.send(url, {**sent_payload, "body": "Changed"}).status_code, 409)
        self.api.force_authenticate(self.owner)
        result = self.api.post(review, {"decision": "APPROVE", "version": 1}, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        contract.refresh_from_db()
        self.assertEqual(contract.status, Contract.Status.COMPLETED)
        self.assertEqual(self.api.post(bid_path(self.bid), first_payload, format="json").status_code, 200)
        self.api.force_authenticate(self.first)
        replay = self.send(url, sent_payload)
        self.assertEqual(replay.status_code, 200)
        self.assertEqual(replay.data["id"], message.data["id"])
        self.assertEqual(self.send(url).status_code, 409)
        self.assertEqual(self.read(url, first_message["id"]).status_code, 200)
        self.assertEqual(Message.objects.count(), 2)

    def test_scope_and_profile_gate(self):
        url, message = self.start(payload("private-marker"))
        rival_url, rival_message = self.start(bid=self.rival)
        self.assertEqual(self.api.get(url + "messages/", {"before": rival_message["id"]}).status_code, 404)
        self.assertEqual(self.read(url, rival_message["id"]).status_code, 404)
        outsider = self.account("outsider", "CLIENT")
        outsider.is_staff = outsider.is_superuser = True
        outsider.save(update_fields=["is_staff", "is_superuser"])
        for user in (outsider, self.second):
            self.api.force_authenticate(user)
            for path in (bid_path(self.bid), url, url + "messages/"):
                self.assertEqual(self.api.get(path).status_code, 404)
            self.assertEqual(self.api.post(bid_path(self.bid), payload(), format="json").status_code, 404)
            self.assertEqual(self.send(url).status_code, 404)
            self.assertEqual(self.read(url, message["id"]).status_code, 404)
            self.assertEqual(self.api.get(INBOX, {"q": "private-marker"}).data["count"], 0)
        self.assertEqual(self.api.get(rival_url).status_code, 200)
        self.api.force_authenticate(None)
        self.assertEqual(self.api.get(UNREAD).status_code, 401)
        profile = self.first.freelancer_profile
        profile.bio = ""
        profile.save(update_fields=["bio"])
        self.api.force_authenticate(self.first)
        for path in (bid_path(self.bid), INBOX, INBOX + "?q=private-marker", UNREAD, url, url + "messages/"):
            self.assertEqual(self.api.get(path).status_code, 403)
        self.assertEqual(self.api.post(bid_path(self.bid), payload(), format="json").status_code, 403)
        self.assertEqual(self.send(url).status_code, 403)
        self.assertEqual(self.read(url, message["id"]).status_code, 403)

    def test_validation_and_database_guards(self):
        for body in (payload(" "), payload("x" * 5001), payload(42), payload("a\x00b"), payload(key="invalid")):
            self.assertEqual(self.api.post(bid_path(self.bid), body, format="json").status_code, 400)
        invalid_unicode = self.api.post(
            bid_path(self.bid), json.dumps(payload("\ud800")), content_type="application/json",
        )
        self.assertEqual(invalid_unicode.status_code, 400)
        self.assertFalse(Conversation.objects.exists())
        url, _ = self.start(payload("x" * 5000))
        self.assertEqual(self.api.get(url + "messages/", {"after": "wrong"}).status_code, 400)
        self.assertEqual(self.api.get(url + "messages/", {"after": uuid4(), "before": uuid4()}).status_code, 400)
        self.assertEqual(self.api.get(INBOX, {"q": "x"}).status_code, 400)
        for model in (Conversation, Message):
            with self.assertRaises(IntegrityError), transaction.atomic():
                model.objects.update(public_id=uuid4())
        conversation = Conversation.objects.get()
        with self.assertRaises(IntegrityError), transaction.atomic():
            Conversation.objects.create(bid=self.bid, last_sequence=1, last_message_at=conversation.last_message_at)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Conversation.objects.update(client_read_sequence=2)
        original = Message.objects.get()
        for overrides in ({"sequence": 2}, {"client_message_id": uuid4()},
                          {"sequence": 2, "client_message_id": uuid4(), "public_id": uuid1()}):
            values = dict(conversation=conversation, sender=self.owner, sequence=1, body="Duplicate",
                          created_at=original.created_at, client_message_id=original.client_message_id)
            with self.assertRaises(IntegrityError), transaction.atomic():
                Message.objects.create(**(values | overrides))

    def test_first_message_failure_rolls_back_conversation(self):
        create = QuerySet.create

        def fail_message(queryset, **values):
            if queryset.model is Message:
                self.assertTrue(Conversation.objects.filter(bid=self.bid).exists())
                raise IntegrityError("synthetic message write failure")
            return create(queryset, **values)

        with patch.object(QuerySet, "create", fail_message), self.assertRaises(IntegrityError):
            self.api.post(bid_path(self.bid), payload(), format="json")
        self.assertFalse(Conversation.objects.exists())
        self.assertFalse(Message.objects.exists())

    def test_pagination_and_incremental_search(self):
        url, first = self.start(payload("Message 0"))
        for index in range(1, 54):
            self.assertEqual(self.send(url, payload(f"Message {index}")).status_code, 201)
        history = self.api.get(url + "messages/").data
        self.assertEqual([row["body"] for row in history["results"]], [f"Message {i}" for i in range(4, 54)])
        older = self.api.get(urlsplit(history["next"]).path + "?" + urlsplit(history["next"]).query).data
        self.assertEqual([row["body"] for row in older["results"]], [f"Message {i}" for i in range(4)])
        self.assertIsNone(older["next"])
        newer = self.api.get(url + "messages/", {"after": first["id"]}).data
        self.assertEqual([row["body"] for row in newer["results"]], [f"Message {i}" for i in range(1, 51)])
        follow = urlsplit(newer["next"])
        self.assertEqual([row["body"] for row in self.api.get(follow.path + "?" + follow.query).data["results"]],
                         ["Message 51", "Message 52", "Message 53"])
        self.assertEqual(len(self.api.get(url + "messages/", {"q": "MESSAGE 5"}).data["results"]), 5)
        for term in ("logo", "first example", "message 53"):
            self.assertEqual(self.api.get(INBOX, {"q": term}).data["count"], 1)
        for _ in range(20):
            job = self.make_job()
            with patch.object(self, "job", job):
                self.start(bid=self.make_bid(self.first))
        inbox = self.api.get(INBOX).data
        self.assertEqual((inbox["count"], len(inbox["results"])), (21, 20))

    def test_unread_counts_scope_and_monotonic_acknowledgements(self):
        url, first = self.start()
        self.start(bid=self.rival)
        self.check_unread(0, 0)
        self.api.force_authenticate(self.first)
        self.check_unread(1, 1)
        self.assertEqual(self.api.get(url + "messages/").data["results"][0].get("client_message_id"), None)
        own = self.send(url).data
        self.check_unread(1, 1)
        self.api.force_authenticate(self.owner)
        second = self.send(url).data
        self.check_unread(1, 1)
        self.api.force_authenticate(self.first)
        self.check_unread(2, 1)
        self.assertEqual(self.api.get(url).data["unread_count"], 2)
        self.assertEqual(self.read(url, own["id"]).data["unread_count"], 1)
        self.assertEqual(self.read(url, first["id"]).data["through_message_id"], own["id"])
        self.assertEqual(self.read(url, second["id"]).data["unread_count"], 0)
        self.check_unread(0, 0)
        self.api.force_authenticate(self.second)
        self.check_unread(1, 1)


class MessagingConcurrencyTests(MessagingFixtures, TransactionTestCase):
    def compete(self, actor, worker_url, worker_body, holder_action, worker_lock_path):
        ready = Event()

        def signal_then_lock(job_id):
            ready.set()
            return lock_job(job_id)

        def worker():
            try:
                client = APIClient()
                client.force_authenticate(actor)
                return client.post(worker_url, worker_body, format="json")
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=1) as pool, patch(worker_lock_path, side_effect=signal_then_lock):
            with transaction.atomic():
                lock_job(self.job.pk)
                future = pool.submit(worker)
                self.assertTrue(ready.wait(timeout=10), "Worker did not reach the job lock")
                holder = holder_action()
            return holder, future.result(timeout=10)

    def test_concurrent_initiation_conflict_and_replay(self):
        for same_key in (False, True):
            with self.subTest(same_key=same_key):
                path = bid_path(self.bid if not same_key else self.rival)
                body = payload()
                winner, contender = self.compete(
                    self.owner, path, body if same_key else payload(),
                    lambda: self.api.post(path, body, format="json"), "messaging.services.lock_job",
                )
                self.assertEqual(winner.status_code, 201)
                self.assertEqual(contender.status_code, 200 if same_key else 409)
        self.assertEqual(Conversation.objects.count(), 2)
        self.assertEqual(Message.objects.count(), 2)

    def completion_race(self, closes_first):
        url, _ = self.start()
        contract, review_url = self.prepare_final_review()
        self.api.force_authenticate(self.owner)
        review_data = {"decision": "APPROVE", "version": 1}
        if closes_first:
            review, send = self.compete(
                self.first, url + "messages/", payload(),
                lambda: self.api.post(review_url, review_data, format="json"), "messaging.services.lock_job",
            )
        else:
            send, review = self.compete(
                self.owner, review_url, review_data, lambda: self.send(url), "contracts.deliveries.lock_job",
            )
        self.assertEqual(review.status_code, 201, review.data)
        self.assertEqual(send.status_code, 409 if closes_first else 201, send.data)
        contract.refresh_from_db()
        self.job.refresh_from_db()
        self.assertEqual((contract.status, self.job.status), (Contract.Status.COMPLETED, Job.Status.COMPLETED))
        self.assertEqual(list(Message.objects.order_by("sequence").values_list("sequence", flat=True)),
                         [1] if closes_first else [1, 2])

    def test_completion_wins_job_lock(self):
        self.completion_race(closes_first=True)

    def test_send_wins_job_lock(self):
        self.completion_race(closes_first=False)
