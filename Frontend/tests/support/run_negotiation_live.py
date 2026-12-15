"""Run the browser workflow with authenticated synthetic accounts in an isolated PostgreSQL database."""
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
        for role in ("CLIENT", "FREELANCER"):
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
        if dispute_run:
            from django.contrib.auth.models import Permission
            moderator = CustomUser.objects.create_user(email="moderator@example.invalid", password=password,
                                                      role="CLIENT", is_verified=True)
            moderator.user_permissions.add(Permission.objects.get(content_type__app_label="contracts", codename="moderate_dispute"))
        job = Job.objects.create(client=owner, title="Design a studio portfolio", budget_min=100, budget_max=900,
                                 description="Create a portfolio and prepare a reviewed handoff.")
        job.categories.add(category)
        with tempfile.TemporaryDirectory() as samples, make_server("127.0.0.1", 0, get_wsgi_application(), server_class=LocalServer, handler_class=QuietHandler) as server:
            Image.init()  # The PDF writer uses the JPEG encoder internally.
            sample = Image.new("RGB", (4, 4), "green")
            for ext in ("pdf", "png", "jpg", "jpeg"):
                sample.save(Path(samples) / f"sample.{ext}")
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                env = {**os.environ, "DEALANCER_NEGOTIATION_TEST":"1", "DEALANCER_BROWSER_PASSWORD":password,
                       "DEALANCER_SAMPLES":samples, "DEALANCER_JOB_ID":str(job.public_id), "VITE_API_BASE_URL":f"http://127.0.0.1:{server.server_port}/api"}
                subprocess.run([shutil.which("node"), "node_modules/@playwright/test/cli.js", "test",
                                "negotiation-live.spec.js", "--workers=1"], cwd=frontend, env=env, check=True)
            finally:
                server.shutdown()
                thread.join()
        contract = Contract.objects.get(job=job)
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
        assert [msg.to for msg in mail.outbox] == [[worker.email]]
        print("Verified pinned version 4, two rounds and one in-memory hiring email.")
    finally:
        connections.close_all()
        assert connection.settings_dict["NAME"] == isolated and isolated != original
        connection.creation.destroy_test_db(original, verbosity=0)


if __name__ == "__main__":
    from django.test import override_settings
    with tempfile.TemporaryDirectory() as private:
        alias = settings.STORAGES["deliveries"]
        storage = {**alias, "OPTIONS": {**alias["OPTIONS"], "location": private}}
        with override_settings(STORAGES={**settings.STORAGES, "deliveries": storage}):
            run()
