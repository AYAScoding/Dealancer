"""Opt-in manual development: local email files and eager tasks, without Redis."""

import logging
import re
from copy import deepcopy

from django.utils.log import DEFAULT_LOGGING

from .recovery_settings import *  # noqa: F403


FRONTEND_URL = "http://localhost:5173"
EMAIL_BACKEND = "django.core.mail.backends.filebased.EmailBackend"
EMAIL_FILE_PATH = BASE_DIR / ".local-mailbox"  # noqa: F405
DEFAULT_FROM_EMAIL = "dealancer@localhost"


class HideVerificationLinks(logging.Filter):
    """Keep verification credentials out of local HTTP request logs."""

    def filter(self, record):
        message = record.getMessage()
        if "/api/auth/verify-email/" in message:
            record.msg = re.sub(
                r'(/api/auth/verify-email/)[^\s"?]+',
                r"\1[redacted]/",
                message,
            )
            record.args = ()
        return True


LOGGING = deepcopy(DEFAULT_LOGGING)
LOGGING["filters"]["hide_verification_links"] = {"()": HideVerificationLinks}
for handler in LOGGING["handlers"].values():
    handler.setdefault("filters", []).append("hide_verification_links")
