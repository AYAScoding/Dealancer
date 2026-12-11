import re

from django.core.files.storage import storages
from django.core.management.base import BaseCommand

from contracts.models import SubmissionAttachment


class Command(BaseCommand):
    help = "Compare private delivery objects to attachment metadata without modifying either."

    def handle(self, *args, **options):
        storage = storages["deliveries"]
        try:
            directories, files = storage.listdir("")
        except FileNotFoundError:
            directories, files = [], []
        # The delivery backend uses a dedicated flat namespace of generated keys.
        stored = set(files)
        missing = 0
        for key, public_id in SubmissionAttachment.objects.values_list("storage_key", "public_id").iterator():
            if key in stored:
                stored.remove(key)
            else:
                missing += 1
                self.stdout.write(f"Missing file for attachment {public_id}")
        for key in sorted(stored):
            label = key if re.fullmatch(r"[a-f0-9]{32}\\.[a-z]+", key) else "[unexpected filename]"
            self.stdout.write(f"Unreferenced file {label}")
        self.stdout.write(f"Orphans: {len(stored)}. Missing: {missing}. Unexpected directories: {len(directories)}.")
