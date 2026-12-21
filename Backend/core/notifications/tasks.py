from celery import shared_task
from django.db import connection

from .outbox import BATCH_SIZE, claim_next, deliver, recover_expired


@shared_task(ignore_result=True)
def drain_email_outbox():
    if connection.in_atomic_block:
        raise RuntimeError("Drain only committed marketplace email.")
    recover_expired()
    for _ in range(BATCH_SIZE):
        row = claim_next()
        if row is None:
            break
        deliver(row)
