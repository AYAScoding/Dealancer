"""Rehearse the hiring cutover without a network broker or email delivery."""

from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from celery import Celery
from celery.contrib.testing.worker import start_worker
from django.db import connection, connections
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase, override_settings

from jobs.tasks import send_hiring_emails
from jobs.tests import MarketplaceFixtures

from .models import DeliveryState, EmailOutbox, Event, Notification
from .tasks import drain_email_outbox


class HiringCutoverRehearsal(MarketplaceFixtures, TransactionTestCase):
    def test_queued_legacy_task_then_migration_and_single_new_delivery_path(self):
        queue = f"cutover-{uuid4().hex}"
        legacy_name = "jobs.tasks.send_hiring_emails"
        drain_name = "notifications.tasks.drain_email_outbox"
        self.assertEqual((send_hiring_emails.name, drain_email_outbox.name), (legacy_name, drain_name))

        # Explicit memory broker and local file backend prevent contact with real delivery services.
        app = Celery("cutover-rehearsal", broker="memory://", backend="cache+memory://", set_as_current=False)
        app.conf.update(task_default_queue=queue, task_always_eager=False, worker_prefetch_multiplier=1)

        def bind(task):
            run = task.run

            @app.task(name=task.name)
            def execute(*args):
                try:
                    return run(*args)
                finally:
                    connections.close_all()
            return execute

        bind(send_hiring_emails)
        bind(drain_email_outbox)

        def migrate(target):
            MigrationExecutor(connection).migrate([("notifications", target)])

        def recipients(mailbox):
            return [line.removeprefix("To: ") for path in Path(mailbox).glob("*")
                    for line in path.read_text(encoding="utf-8").splitlines() if line.startswith("To: ")]

        expected = [self.first.email, self.second.email]
        with app, TemporaryDirectory() as mailbox, override_settings(
            EMAIL_BACKEND="django.core.mail.backends.filebased.EmailBackend", EMAIL_FILE_PATH=mailbox,
            DEFAULT_FROM_EMAIL="dealancer@example.invalid",
        ):
            migrate(None)
            try:
                # Emulate the old writer: the same marketplace transaction without notification writes,
                # followed by a committed legacy hire task that is waiting in the queue.
                with patch("jobs.services.record"):
                    self.assertEqual(self.hire().status_code, 200)
                legacy = app.send_task(legacy_name, args=[self.job.pk, self.bid.pk], queue=queue)
                self.assertCountEqual(recipients(mailbox), [])
                with start_worker(app, pool="solo", queues=[queue], perform_ping_check=False):
                    legacy.get(timeout=20)
                    self.assertCountEqual(recipients(mailbox), expected)
            finally:
                migrate("0001_initial")

            self.assertFalse(Notification.objects.exists())
            self.assertFalse(EmailOutbox.objects.exists())
            self.job = self.make_job()
            self.bid = self.make_bid(self.first)
            self.rival = self.make_bid(self.second)
            with patch("celery.app.task.Task.apply_async", side_effect=RuntimeError("offline")) as publish:
                self.assertEqual(self.hire().status_code, 200)
                self.assertEqual(self.hire().status_code, 409)
            publish.assert_not_called()
            self.assertCountEqual(recipients(mailbox), expected)
            self.assertCountEqual(
                EmailOutbox.objects.values_list("to_email", "notification__event_type", "state"),
                [(self.first.email, Event.HIRED, DeliveryState.PENDING),
                 (self.second.email, Event.PROPOSAL_REJECTED_BY_HIRE, DeliveryState.PENDING)],
            )
            with start_worker(app, pool="solo", queues=[queue], perform_ping_check=False):
                for _ in range(2):
                    app.send_task(drain_name, queue=queue, ignore_result=False).get(timeout=20)
            self.assertEqual(EmailOutbox.objects.filter(state=DeliveryState.SENT).count(), 2)
            self.assertCountEqual(recipients(mailbox), expected * 2)
