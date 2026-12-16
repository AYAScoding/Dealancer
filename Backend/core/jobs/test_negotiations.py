from concurrent.futures import ThreadPoolExecutor
from io import StringIO
from threading import Barrier
from unittest.mock import patch

from django.contrib import admin
from django.core.management import call_command
from django.db import IntegrityError, connection, connections, transaction
from django.test import TestCase, TransactionTestCase
from rest_framework.test import APIClient

from .models import Contract, NegotiationRequest, ProposalVersion
from .tests import MarketplaceFixtures


class NegotiationFlow(MarketplaceFixtures):
    def post(self, actor, bid, path, **data):
        self.api.force_authenticate(actor)
        return self.api.post(f"/api/bids/{bid.public_id}/{path}/", data, format="json")

    def start(self, bid=None, **extra):
        bid = bid or self.bid
        return self.post(self.owner, bid, "negotiations", proposal_version_id=str(bid.current_version.public_id),
                         comment="Review delivery plan", **extra)

    def respond(self, rid, decision, **extra):
        return self.post(self.first, self.bid, f"negotiations/{rid}/respond",
                         proposal_version_id=str(self.bid.current_version.public_id), decision=decision, **extra)

    def review(self, rid, version, decision, **extra):
        return self.post(self.owner, self.bid, f"negotiations/{rid}/review",
                         proposal_version_id=version, decision=decision, **extra)

    def terms(self):
        return {"cover_letter": "Revised scope", "proposed_amount": "30.00", "estimated_days": 4,
                "milestones": [{"scope": "Deliver", "due_day": 4, "amount": "30.00"}]}


class NegotiationTests(NegotiationFlow, TestCase):
    def test_multiple_competitors_and_final_hire(self):
        first = self.start().data["id"]
        other = self.start(self.rival).data["id"]
        self.assertEqual(self.start().status_code, 409)
        self.assertEqual(self.hire().status_code, 409)
        with self.captureOnCommitCallbacks() as callbacks:
            response = self.respond(first, "ACCEPT", comment="Confirmed on this snapshot")
        self.assertEqual(response.data["state"], "AGREED")
        self.assertFalse(callbacks)
        self.job.refresh_from_db()
        self.assertEqual(self.job.status, "OPEN")
        self.assertEqual(self.job.bids.filter(status="PENDING").count(), 2)
        self.assertFalse(Contract.objects.exists())
        for data in [{}, {"negotiation_id": other, "proposal_version_id": str(self.bid.current_version.public_id)},
                     {"proposal_version_id": str(self.bid.current_version.public_id)}]:
            self.assertEqual(self.post(self.owner, self.bid, "accept", **data).status_code, 409)
        self.assertEqual(self.post(self.owner, self.bid, "accept", negotiation_id=first,
                                   proposal_version_id=str(self.bid.current_version.public_id)).status_code, 200)
        self.assert_hired(self.bid)
        self.assertEqual(NegotiationRequest.objects.get(public_id=other).state, "CLOSED")

    def test_counter_followup_and_stale_agreement(self):
        original = str(self.bid.current_version.public_id)
        round1 = self.start().data["id"]
        counter = self.respond(round1, "COUNTER", terms=self.terms())
        self.assertEqual(counter.status_code, 200, counter.data)
        version = counter.data["response_version"]["id"]
        self.assertNotEqual(version, original)
        self.assertEqual(self.review(round1, original, "AGREE").status_code, 409)
        follow = self.review(round1, version, "REQUEST_CHANGES", comment="Confirm this scope.")
        self.bid.refresh_from_db()
        round2 = follow.data["id"]
        self.assertEqual(self.respond(round2, "ACCEPT").status_code, 200)
        round3 = self.start(previous_round_id=round2).data["id"]
        self.assertEqual(self.respond(round3, "DECLINE").status_code, 200)
        self.assertEqual(self.post(self.owner, self.bid, "accept", negotiation_id=round2,
                                   proposal_version_id=version).status_code, 409)
        result = self.api.get(f"/api/bids/{self.bid.public_id}/negotiations/").data
        self.assertEqual([r["state"] for r in result["results"]], ["DECLINED", "AGREED", "SUPERSEDED"])
        self.assertEqual(result["results"][-1]["target_version"]["id"], original)
        self.assertEqual(result["results"][-1]["response_version"]["milestones"][0]["due_day"], 4)

    def test_counter_review_and_generic_edit(self):
        first = self.start().data["id"]
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.patch(f"/api/bids/{self.bid.public_id}/", {"cover_letter": "New"}).status_code, 409)
        version = self.respond(first, "COUNTER", terms=self.terms()).data["response_version"]["id"]
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.bid.negotiations.filter(public_id=first).update(response_comment="replacement")
        self.assertEqual(self.review(first, version, "DECLINE").data["state"], "DECLINED")
        self.bid.refresh_from_db()
        second = self.start(previous_round_id=first).data["id"]
        version = self.respond(second, "COUNTER", terms={**self.terms(), "cover_letter": "Final scope"}).data["response_version"]["id"]
        self.assertEqual(self.review(second, version, "AGREE").data["state"], "AGREED")
        self.assertEqual(self.review(second, version, "DECLINE").status_code, 409)
        self.assertEqual(self.post(self.owner, self.bid, "accept", negotiation_id=second, proposal_version_id=version).status_code, 200)
        contract = Contract.objects.get()
        self.assertEqual(str(contract.hired_version.public_id), version)
        self.assertEqual(list(contract.execution_milestones.values_list("source_id", flat=True)),
                         list(contract.hired_version.milestones.values_list("pk", flat=True)))
        audit = StringIO()
        call_command("audit_marketplace", stdout=audit)
        self.assertIn("Findings: 0", audit.getvalue())

    def test_authorization_and_retention(self):
        rid = self.start().data["id"]
        path = f"/api/bids/{self.bid.public_id}/negotiations/"
        inspector = admin.site._registry[NegotiationRequest]
        self.assertFalse(inspector.has_change_permission(None))
        self.assertFalse(inspector.has_delete_permission(None))
        self.assertFalse(inspector.has_add_permission(None))
        for actor, expected in [(None, 401), (self.second, 404), (self.account("other", "CLIENT"), 404)]:
            self.api.force_authenticate(actor)
            self.assertEqual(self.api.get(path).status_code, expected)
        self.assertEqual(self.post(self.first, self.bid, "negotiations", proposal_version_id=str(self.bid.current_version.public_id),
                                   comment="test").status_code, 403)
        self.assertEqual(self.post(self.owner, self.bid, f"negotiations/{rid}/respond", decision="ACCEPT",
                                   proposal_version_id=str(self.bid.current_version.public_id)).status_code, 403)
        self.api.force_authenticate(self.first)
        self.assertEqual(self.api.get(path).status_code, 200)
        self.assertEqual(self.respond(rid, "ACCEPT", terms=self.terms()).status_code, 400)
        self.assertEqual(self.api.delete(f"/api/bids/{self.bid.public_id}/").status_code, 409)
        self.assertEqual(self.api.patch(f"/api/bids/{self.bid.public_id}/withdraw/").status_code, 200)
        self.assertEqual(self.api.get(path).data["results"][0]["state"], "CLOSED")

    def test_new_snapshot_invalidates_agreement(self):
        stale_id = str(self.bid.current_version.public_id)
        response = self.post(self.owner, self.bid, "negotiations", proposal_version_id=str(self.rival.current_version.public_id),
                             comment="Different bid")
        self.assertEqual(response.status_code, 409)
        rid = self.start().data["id"]
        self.assertEqual(self.respond(rid, "ACCEPT").status_code, 200)
        url = f"/api/bids/{self.bid.public_id}/"
        self.assertEqual(self.api.patch(url, {"estimated_days": 5}).status_code, 409)
        edit = self.api.patch(url, {"estimated_days": 5, "proposal_version_id": stale_id})
        self.assertEqual(edit.status_code, 200)
        for version in (stale_id, edit.data["proposal_version_id"]):
            result = self.post(self.owner, self.bid, "accept", negotiation_id=rid, proposal_version_id=version)
            self.assertEqual(result.status_code, 409)
        self.assertFalse(Contract.objects.exists())

    def test_counter_must_change_terms_and_match_totals(self):
        rid = self.start().data["id"]
        existing = self.bid.current_version
        terms = {"cover_letter": existing.cover_letter, "proposed_amount": str(existing.proposed_amount),
                 "estimated_days": existing.estimated_days,
                 "milestones": list(existing.milestones.values("scope", "due_day", "amount"))}
        for payload in [terms, {**self.terms(), "proposed_amount": "99"}]:
            self.assertEqual(self.respond(rid, "COUNTER", terms=payload).status_code, 400)
        self.assertEqual(self.bid.versions.count(), 1)
        self.assertEqual(self.bid.negotiations.get().state, "AWAITING_FREELANCER")

    def test_cancel_closes_open_round_and_preserves_response(self):
        rid = self.start().data["id"]
        self.respond(rid, "COUNTER", terms=self.terms(), comment="New terms")
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.delete(f"/api/jobs/{self.job.public_id}/").status_code, 409)
        self.assertEqual(self.api.patch(f"/api/jobs/{self.job.public_id}/update_status/", {"status":"CANCELLED"}).status_code, 200)
        row = NegotiationRequest.objects.get(public_id=rid)
        self.assertEqual((row.state, row.response_comment), ("CLOSED", "New terms"))
        for action in (lambda: NegotiationRequest.objects.filter(public_id=rid).update(client_comment="edit"),
                       lambda: NegotiationRequest.objects.filter(public_id=rid).delete()):
            with self.assertRaises(IntegrityError), transaction.atomic():
                action()

    def test_rollback_of_counter_and_competing_closure(self):
        rid = self.start().data["id"]
        count = ProposalVersion.objects.count()
        with patch.object(NegotiationRequest, "save", side_effect=IntegrityError("test")):
            with self.assertRaises(IntegrityError):
                self.respond(rid, "COUNTER", terms=self.terms())
        self.assertEqual(ProposalVersion.objects.count(), count)
        with patch.object(Contract.objects, "create", side_effect=IntegrityError("test")):
            with self.assertRaises(IntegrityError):
                self.post(self.owner, self.rival, "accept")
        self.assertEqual(NegotiationRequest.objects.get(public_id=rid).state, "AWAITING_FREELANCER")

    def test_unique_open_round_and_audit(self):
        rid = self.start().data["id"]
        with self.assertRaises(IntegrityError), transaction.atomic():
            self.bid.negotiations.create(target_version=self.bid.current_version, client_comment="duplicate")
        self.bid.negotiations.filter(public_id=rid).update(response="COUNTER")
        output = StringIO()
        call_command("audit_marketplace", stdout=output)
        self.assertIn("inconsistent response evidence", output.getvalue())


class ConcurrentNegotiationTests(NegotiationFlow, TransactionTestCase):
    def race(self, paths):
        self.assertEqual(connection.vendor, "postgresql")
        ready = Barrier(2, timeout=10)

        def compete(args):
            actor, path, data = args

            def wait_for_lock(execute, sql, params, many, ctx):
                if "FOR UPDATE" in sql.upper():
                    ready.wait()
                return execute(sql, params, many, ctx)

            try:
                api = APIClient()
                api.force_authenticate(actor)
                with connection.cursor() as cursor:
                    cursor.execute("SELECT pg_backend_pid()")
                    pid = cursor.fetchone()[0]
                with connection.execute_wrapper(wait_for_lock):
                    response = api.post(f"/api/bids/{self.bid.public_id}/{path}/", data, format="json")
                return response.status_code, pid
            finally:
                connections.close_all()

        with patch("jobs.services.send_hiring_emails.delay"), ThreadPoolExecutor(2) as pool:
            outcomes = list(pool.map(compete, paths))
        codes, pids = zip(*outcomes)
        self.assertNotEqual(*pids)
        return codes

    def test_negotiation_versus_hiring(self):
        version = str(self.bid.current_version.public_id)
        codes = self.race([(self.owner, "negotiations", {"proposal_version_id":version,"comment":"Discuss"}),
                           (self.owner, "accept", {"proposal_version_id":version})])
        self.assertIn(codes, [(201,409),(409,200)])
        if codes[0] == 201:
            self.assertEqual(self.bid.negotiations.count(), 1)
            self.assertFalse(Contract.objects.exists())
        else:
            self.assert_hired(self.bid)
            self.assertFalse(self.bid.negotiations.exists())

    def test_concurrent_responses(self):
        path = f"negotiations/{self.start().data['id']}/respond"
        actions = [(self.first,path,{"decision":decision,"proposal_version_id":str(self.bid.current_version.public_id)})
                   for decision in ("ACCEPT","DECLINE")]
        self.assertCountEqual(self.race(actions), [200,409])
        self.assertIn(self.bid.negotiations.get().state, ["AGREED","DECLINED"])
