"""Opt-in local verification settings; normal ``core.settings`` stays unchanged.

Use --settings=core.recovery_settings for checks and disposable tests while
Redis is unavailable. This module never sends email or connects Celery to Redis.
"""

from uuid import uuid4

from .settings import *  # noqa: F403


DATABASES = {  # noqa: F405
    **DATABASES,
    "default": {
        **DATABASES["default"],
        "USER": env("PGUSER", default=DATABASES["default"]["USER"]),
        "PASSWORD": env("PGPASSWORD", default=DATABASES["default"]["PASSWORD"]),
        "TEST": {"NAME": "test_dealancer_recovery_" + uuid4().hex},
    },
}

EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
CELERY_TASK_ALWAYS_EAGER = True
CELERY_TASK_EAGER_PROPAGATES = True
CELERY_BROKER_URL = "memory://"
CELERY_RESULT_BACKEND = "cache+memory://"
