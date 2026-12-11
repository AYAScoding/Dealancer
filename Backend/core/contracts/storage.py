"""Private object storage. Only the authenticated download view opens these objects."""
import logging
import re
import warnings
from pathlib import Path
from uuid import uuid4

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.core.files.storage import FileSystemStorage, storages
from PIL import Image
from rest_framework import serializers
from rest_framework.exceptions import APIException

logger = logging.getLogger(__name__)


class PrivateStorage(FileSystemStorage):
    def __init__(self, *, location, **kwargs):
        if Path(location).resolve().is_relative_to(Path(settings.MEDIA_ROOT).resolve()):
            raise ImproperlyConfigured("Delivery storage must be outside public media.")
        super().__init__(location=location, **kwargs)

    def url(self, name):
        raise NotImplementedError("Private files require an authorized download.")


class StorageUnavailable(APIException):
    status_code = 503
    default_detail = "Private file storage is unavailable. Try again later."


MIME = {"txt": "text/plain", "pdf": "application/pdf", "jpg": "image/jpeg",
        "jpeg": "image/jpeg", "png": "image/png"}


def validate_upload(upload):
    if not 0 < upload.size <= settings.SUBMISSION_MAX_FILE_BYTES:
        raise serializers.ValidationError("The file is empty or exceeds the file size limit.")
    suffix = Path(upload.name).suffix[1:].lower()
    if suffix not in MIME or suffix not in settings.SUBMISSION_FILE_TYPES:
        raise serializers.ValidationError("Unsupported delivery file type.")
    try:
        upload.seek(0)
        if suffix == "pdf":
            header = upload.read(8)
            upload.seek(max(0, upload.size - 1024))
            if not header.startswith(b"%PDF-") or not upload.read().rstrip().endswith(b"%%EOF"):
                raise ValueError
        elif suffix == "txt":
            text = upload.read().decode("utf-8-sig")
            if not text.strip() or any(ord(char) < 32 and char not in "\r\n\t" for char in text):
                raise ValueError
        else:
            with warnings.catch_warnings():
                warnings.simplefilter("error", Image.DecompressionBombWarning)
                formats = ["PNG" if suffix == "png" else "JPEG"]
                with Image.open(upload, formats=formats) as image:
                    if image.width * image.height > 25_000_000:
                        raise ValueError
                    image.verify()
                upload.seek(0)
                with Image.open(upload, formats=formats) as image:
                    image.load()
    except (ValueError, OSError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise serializers.ValidationError("The file content does not match the permitted format.")
    finally:
        upload.seek(0)
    return upload


def save_uploads(files, stored):
    storage = storages["deliveries"]
    for upload in files:
        name = Path(upload.name)
        suffix = name.suffix[1:].lower()
        stem = re.sub(r"[^a-zA-Z0-9_-]+", "_", name.stem)[:120] or "delivery"
        key = f"{uuid4().hex}.{suffix}"
        try:
            if storage.exists(key):
                raise StorageUnavailable()
            # Track the candidate before saving so partially written files are cleaned too.
            stored.append({"storage_key": key, "filename": f"{stem}.{suffix}",
                           "size": upload.size, "content_type": MIME[suffix]})
            stored[-1]["storage_key"] = storage.save(key, upload)
        except OSError as error:
            raise StorageUnavailable() from error


def discard_uploads(stored):
    for item in stored:
        try:
            storages["deliveries"].delete(item["storage_key"])
        except Exception:
            logger.error("Delivery cleanup failed. Run audit_delivery_files.")
