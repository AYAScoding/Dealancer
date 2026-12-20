"""Run the browser workflow with authenticated synthetic accounts in an isolated PostgreSQL database."""
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIServer, WSGIRequestHandler, make_server

frontend = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(frontend.parent / "Backend/core"))
os.environ.setdefault("DJANGO_SETTINGS_MODULE", "core.settings")
from PIL import Image
import django
django.setup()
from django.conf import settings
from django.core import mail
from django.core.wsgi import get_wsgi_application
from django.db import connection, connections
from jobs.models import Contract, Job, NegotiationRequest
from users.models import CustomUser, SkillCategory, Skill


class LocalServer(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class QuietHandler(WSGIRequestHandler):
    def log_message(self, *args):
        pass


RULINGS = ("REQUIRE_REVISION", "APPROVE_SUBMISSION", "CANCEL")


def seed_contracts(owner, worker, category, scenarios):
    from rest_framework.test import APIClient

    api = APIClient(HTTP_HOST="127.0.0.1")
    targets = {}
    for scenario in scenarios:
        job = Job.objects.create(client=owner, title=f"Contract scenario {scenario}",
                                 budget_min=100, budget_max=900, description="Prepare two design deliverables.")
        job.categories.add(category)
        api.force_authenticate(worker)
        bid = api.post("/api/bids/", {
            "job": str(job.public_id), "cover_letter": "Two deliverables.", "proposed_amount": "300.00",
            "estimated_days": 8, "milestones": [
                {"scope": "Design exploration", "due_day": 3, "amount": "125.00"},
                {"scope": "Final design files", "due_day": 8, "amount": "175.00"},
            ],
        }, format="json")
        assert bid.status_code == 201, bid.data
        api.force_authenticate(owner)
        assert api.post(f"/api/bids/{bid.data['id']}/accept/").status_code == 200
        contract = Contract.objects.get(job=job)
        first, final = contract.execution_milestones.all()
        root = f"/contracts/{contract.public_id}"
        submissions = f"/api{root}/milestones/{first.public_id}/submissions/"
        api.force_authenticate(worker)
        delivery = api.post(submissions, {"description": "Approved design exploration."}, format="json")
        assert delivery.status_code == 201
        api.force_authenticate(owner)
        assert api.post(f"{submissions}{delivery.data['id']}/review/",
                        {"decision": "APPROVE", "version": 1}, format="json").status_code == 201
        targets[scenario] = {"root": root, "milestone": str(final.public_id)}
    return targets


def verify_resolutions(targets, owner, moderator):
    from contracts.models import SubmissionReview

    for ruling, target in targets.items():
        contract = Contract.objects.select_related("job").get(public_id=target["root"].rsplit("/", 1)[-1])
        first, final = contract.execution_milestones.all()
        case = contract.disputes.get()
        statement = case.statements.get()
        pinned = final.submissions.get(version=1)
        assert case.status == "RESOLVED" and case.resolution == ruling
        assert case.reviewed_by == case.resolved_by == moderator
        assert case.milestone == final and case.submission == pinned
        assert statement.author == owner and statement.attachments.get().filename == "scope.txt"
        assert pinned.attachments.get().filename == "handoff.txt"
        assert first.status == "APPROVED" and first.submissions.get().review.reviewer == owner
        if ruling == "CANCEL":
            assert contract.status == contract.job.status == "CANCELLED"
            assert final.status == "CANCELLED_WITH_CONTRACT"
            assert not SubmissionReview.objects.filter(submission=pinned).exists()
            assert contract.activities.get(kind="CANCELLED").dispute == case
        else:
            revision = ruling == "REQUIRE_REVISION"
            assert pinned.review.reviewer == moderator and pinned.review.comment == case.explanation
            assert pinned.review.decision == ("REQUEST_REVISION" if revision else "APPROVE")
            assert final.status == ("SUBMITTED" if revision else "APPROVED")
            assert contract.status == ("ACTIVE" if revision else "COMPLETED")
            assert contract.job.status == ("IN_PROGRESS" if revision else "COMPLETED")
            if revision:
                second = final.submissions.get(version=2)
                assert second.description == "Revised according to the ruling."
                assert not SubmissionReview.objects.filter(submission=second).exists()
        assert final.submissions.count() == (2 if ruling == "REQUIRE_REVISION" else 1)
        print(f"Verified persisted {ruling} outcome, actors and evidence.")


def run():
    config = connection.settings_dict
    if connection.vendor != "postgresql" or config["HOST"] not in ("localhost", "127.0.0.1"):
        raise RuntimeError("The workflow requires local PostgreSQL.")
    original = config["NAME"]
    isolated = "test_dealancer_browser_" + uuid.uuid4().hex
    config["TEST"]["NAME"] = isolated
    settings.EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
    settings.CELERY_TASK_ALWAYS_EAGER = True
    settings.CELERY_BROKER_URL = "memory://"
    settings.CELERY_RESULT_BACKEND = "cache+memory://"
    settings.CORS_ALLOWED_ORIGINS = ["http://127.0.0.1:5187"]
    connection.creation.create_test_db(verbosity=0, autoclobber=False, serialize=False)
    try:
        assert connection.settings_dict["NAME"] == isolated
        password = secrets.token_urlsafe(24)
        owner = CustomUser.objects.create_user(email="client@example.invalid", password=password, role="CLIENT",
                                               first_name="Alex", last_name="Morgan", is_verified=True)
        worker = CustomUser.objects.create_user(email="freelancer@example.invalid", password=password, role="FREELANCER",
                                                first_name="Jordan", last_name="Lee", is_verified=True)
        client = owner.client_profile
        client.company_name, client.industry = "Studio", "Design"
        client.save()
        category = SkillCategory.objects.create(name="Design")
        profile = worker.freelancer_profile
        profile.bio, profile.hourly_rate = "Designer", 50
        profile.save()
        profile.categories.add(category)
        profile.skills.add(Skill.objects.create(category=category, name="Design systems"))
        conflict_run = os.environ.get("DEALANCER_DISPUTE_CONFLICT_TEST") == "1"
        resolution_run = os.environ.get("DEALANCER_RESOLUTION_TEST") == "1"
        messaging_run = os.environ.get("DEALANCER_MESSAGING_TEST") == "1"
        notifications_run = os.environ.get("DEALANCER_NOTIFICATION_TEST") == "1"
        focused_run = conflict_run or resolution_run or messaging_run or notifications_run
        for role in (() if focused_run else ("CLIENT", "FREELANCER")):
            outsider = CustomUser.objects.create_user(email=f"other-{role.lower()}@example.invalid",
                password=password, role=role, first_name="Other", last_name="Participant", is_verified=True)
            if role == "CLIENT":
                profile = outsider.client_profile
                profile.company_name, profile.industry = "Other studio", "Design"
            else:
                profile = outsider.freelancer_profile
                profile.bio, profile.hourly_rate = "Other designer", 60
                profile.categories.add(category)
                profile.skills.add(Skill.objects.get(name="Design systems"))
            profile.save()
        dispute_run = os.environ.get("DEALANCER_DISPUTE_TEST") == "1"
        if not conflict_run and (dispute_run or resolution_run):
            from django.contrib.auth.models import Permission
            moderator = CustomUser.objects.create_user(email="moderator@example.invalid", password=password,
                                                      role="CLIENT", is_verified=True)
            moderator.user_permissions.add(Permission.objects.get(content_type__app_label="contracts", codename="moderate_dispute"))
        if conflict_run:
            target = seed_contracts(owner, worker, category, ("duplicate dispute",))["duplicate dispute"]
        elif resolution_run:
            targets = seed_contracts(owner, worker, category, RULINGS)
        else:
            job = Job.objects.create(client=owner, title="Design a studio portfolio", budget_min=100, budget_max=900,
                                     description="Create a portfolio and prepare a reviewed handoff.")
            job.categories.add(category)
        with tempfile.TemporaryDirectory() as samples, make_server("127.0.0.1", 0, get_wsgi_application(), server_class=LocalServer, handler_class=QuietHandler) as server:
            if not focused_run:
                Image.init()  # The PDF writer uses the JPEG encoder internally.
                sample = Image.new("RGB", (4, 4), "green")
                for ext in ("pdf", "png", "jpg", "jpeg"):
                    sample.save(Path(samples) / f"sample.{ext}")
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                env = {**os.environ, "DEALANCER_NEGOTIATION_TEST":"1", "DEALANCER_BROWSER_PASSWORD":password,
                       "VITE_API_BASE_URL":f"http://127.0.0.1:{server.server_port}/api"}
                if conflict_run:
                    env["DEALANCER_DISPUTE_CONFLICT_TARGET"] = target["root"]
                    scenario = "stale dispute opening recovers from a live conflict"
                elif resolution_run:
                    env["DEALANCER_RESOLUTION_TARGETS"] = json.dumps(targets)
                    scenario = "moderator ruling:"
                elif messaging_run:
                    for role, color in (("client", "green"), ("freelancer", "navy")):
                        Image.new("RGB", (32, 32), color).save(Path(samples) / f"{role}-avatar.png")
                    env.update(DEALANCER_JOB_ID=str(job.public_id), DEALANCER_SAMPLES=samples)
                    scenario = "messaging participants"
                elif notifications_run:
                    env.update(DEALANCER_JOB_ID=str(job.public_id))
                    scenario = "notification recipients"
                else:
                    env.update(DEALANCER_SAMPLES=samples, DEALANCER_JOB_ID=str(job.public_id))
                    scenario = "two participants negotiate"
                playwright_config = os.environ.get("DEALANCER_PLAYWRIGHT_CONFIG")
                config_args = ["--config", playwright_config] if playwright_config else []
                if messaging_run:
                    config_args.extend(["--output", "test-results/messaging-live"])
                elif notifications_run:
                    config_args.extend(["--output", "test-results/notifications-live"])
                subprocess.run([shutil.which("node"), "node_modules/@playwright/test/cli.js", "test", *config_args,
                                "negotiation-live.spec.js", "--workers=1", "--grep", scenario],
                               cwd=frontend, env=env, check=True)
            finally:
                server.shutdown()
                thread.join()
        if conflict_run:
            contract = Contract.objects.select_related("job").get(public_id=target["root"].rsplit("/", 1)[-1])
            case = contract.disputes.get()
            assert (case.status, case.opened_by) == ("OPEN", owner)
            assert (contract.status, contract.job.status) == ("ACTIVE", "IN_PROGRESS")
            assert contract.activities.get(kind="DISPUTE_OPENED").dispute == case
            print("Verified one persisted dispute and one opening activity after the conflict.")
            return
        if resolution_run:
            verify_resolutions(targets, owner, moderator)
            return
        contract = Contract.objects.get(job=job)
        if notifications_run:
            from notifications.models import EmailOutbox, Event, Notification

            notifications = Notification.objects.filter(bid=contract.accepted_bid)
            assert set(notifications.values_list("event_type", "recipient_id")) == {
                (Event.PROPOSAL_SUBMITTED, owner.pk),
                (Event.HIRED, worker.pk),
            }
            assert not notifications.filter(read_at__isnull=True).exists()
            assert list(EmailOutbox.objects.filter(notification__in=notifications).values_list("state", flat=True)) == ["PENDING"]
            assert not getattr(mail, "outbox", [])
            print("Verified both recipient notifications were marked read and hiring email stayed pending.")
            return
        if messaging_run:
            conversation = contract.accepted_bid.conversation
            assert contract.status == conversation.bid.job.status == "CANCELLED"
            assert list(conversation.messages.order_by("sequence").values_list("sender_id", "body")) == [
                (owner.pk, "Could we discuss the design handoff?"),
                (worker.pk, "Yes, I will prepare a handoff outline."),
                (owner.pk, "Thanks. Let’s keep the notes in this conversation."),
            ]
            assert conversation.freelancer_read_sequence == 3
            print("Verified three messages on one proposal conversation, a persisted unread cursor and terminal closure.")
            return
        job.refresh_from_db()
        cancelled = os.environ.get("DEALANCER_CANCELLATION_TEST") == "1"
        assert contract.status == job.status == ("CANCELLED" if cancelled else "COMPLETED")
        first, second = contract.execution_milestones.all()
        assert first.status == "APPROVED"
        assert second.status == ("CANCELLED_WITH_CONTRACT" if cancelled else "APPROVED")
        assert list(first.submissions.order_by("version").values_list("version","review__decision")) == [(1,"REQUEST_REVISION"),(2,"APPROVE")]
        assert first.submissions.get(version=1).attachments.count() == 1
        if dispute_run:
            from contracts.models import Dispute
            case = Dispute.objects.get(contract=contract)
            assert case.status == "RESOLVED" and case.resolution == "RESUME" and case.resolved_by == moderator
            assert case.submission.version == 1 and case.superseded_request.status == "OBSOLETE"
            assert case.statements.get().attachments.get().filename == "scope.txt"
        if cancelled:
            assert list(contract.cancellation_requests.order_by("pk").values_list("status", flat=True)) == ["WITHDRAWN", "DECLINED", "APPROVED"]
            assert not second.submissions.exists()
        else:
            assert second.submissions.get(version=1).review.decision == "APPROVE"
        assert contract.hired_version.number == 4 and contract.amount == 300
        assert list(NegotiationRequest.objects.order_by("id").values_list("state", flat=True)) == ["SUPERSEDED", "AGREED"]
        from notifications.models import EmailOutbox, Event

        hiring_intents = EmailOutbox.objects.filter(notification__contract=contract, notification__event_type=Event.HIRED)
        assert list(hiring_intents.values_list("to_email", "state")) == [(worker.email, "PENDING")]
        assert not getattr(mail, "outbox", [])
        print("Verified pinned version 4, two rounds and one pending hiring email intent.")
    finally:
        connections.close_all()
        assert connection.settings_dict["NAME"] == isolated and isolated != original
        connection.creation.destroy_test_db(original, verbosity=0)


if __name__ == "__main__":
    from django.test import override_settings
    with tempfile.TemporaryDirectory() as private:
        alias = settings.STORAGES["deliveries"]
        storage = {**alias, "OPTIONS": {**alias["OPTIONS"], "location": private}}
        overrides = {"STORAGES": {**settings.STORAGES, "deliveries": storage}}
        if os.environ.get("DEALANCER_MESSAGING_TEST") == "1":
            overrides["MEDIA_ROOT"] = Path(private) / "profile-media"
        with override_settings(**overrides):
            run()
