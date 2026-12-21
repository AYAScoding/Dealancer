"""Short database claims and durable retries for marketplace email."""

import smtplib
from datetime import timedelta
from random import randint
from uuid import uuid4

from django.core.mail import BadHeaderError, EmailMessage, get_connection
from django.db import connection, transaction
from django.utils import timezone

from .models import DeliveryState, EmailOutbox, MAX_ATTEMPTS


BATCH_SIZE = 10
LEASE = timedelta(minutes=2)
SMTP_TIMEOUT = 20


def retry_at(now, attempts):
    return now + timedelta(seconds=min(3600, 60 * 2 ** (attempts - 1) + randint(0, 15)))


def failed_fields(attempts, code, now, *, permanent=False):
    exhausted = permanent or attempts >= MAX_ATTEMPTS
    return dict(state=DeliveryState.FAILED if exhausted else DeliveryState.RETRY,
                next_attempt_at=None if exhausted else retry_at(now, attempts),
                claim_token=None, lease_expires_at=None, last_error_code=code, updated_at=now)


@transaction.atomic
def recover_expired():
    now = timezone.now()
    expired = (EmailOutbox.objects.select_for_update(skip_locked=True)
               .filter(state=DeliveryState.SENDING, lease_expires_at__lte=now)
               .order_by("lease_expires_at", "id")[:BATCH_SIZE])
    for row in expired:
        EmailOutbox.objects.filter(pk=row.pk).update(**failed_fields(row.attempts, "lease_expired", now))


@transaction.atomic
def claim_next():
    now = timezone.now()
    row = (EmailOutbox.objects.select_for_update(skip_locked=True)
           .filter(state__in=(DeliveryState.PENDING, DeliveryState.RETRY), next_attempt_at__lte=now)
           .order_by("next_attempt_at", "id").first())
    if row is None:
        return None
    row.state = DeliveryState.SENDING
    row.attempts += 1
    row.claim_token = uuid4()
    row.lease_expires_at = now + LEASE
    row.next_attempt_at = None
    row.save(update_fields=["state", "attempts", "claim_token", "lease_expires_at", "next_attempt_at", "updated_at"])
    return row


def finalize(row, *, error=None, permanent=False):
    now = timezone.now()
    claimed = EmailOutbox.objects.filter(pk=row.pk, state=DeliveryState.SENDING, claim_token=row.claim_token)
    if error is not None:
        return claimed.update(**failed_fields(row.attempts, error, now, permanent=permanent))
    return claimed.update(state=DeliveryState.SENT, claim_token=None, lease_expires_at=None,
                          sent_at=now, last_error_code="", updated_at=now)


def deliver(row):
    # The worker cannot enter the external I/O section from an open business transaction.
    if connection.in_atomic_block:
        raise RuntimeError("Deliver email outside a database transaction.")
    try:
        backend = get_connection(fail_silently=False, timeout=SMTP_TIMEOUT)
        delivered = EmailMessage(row.subject, row.body, row.from_email, [row.to_email],
                                 connection=backend).send()
    except smtplib.SMTPRecipientsRefused as refusal:
        permanent = bool(refusal.recipients) and all(
            500 <= code < 600 for code, _ in refusal.recipients.values()
        )
        finalize(row, error="recipient_refused", permanent=permanent)
    except smtplib.SMTPResponseException as refusal:
        finalize(row, error="smtp_rejected", permanent=500 <= refusal.smtp_code < 600)
    except (BadHeaderError, UnicodeError, ValueError):
        finalize(row, error="invalid_email", permanent=True)
    except (smtplib.SMTPException, OSError):
        finalize(row, error="transport_error")
    else:
        finalize(row, error=None if delivered == 1 else "send_unconfirmed")
