from django.core.management.base import BaseCommand
from django.db.models import Count, Min

from notifications.models import DeliveryState, EmailOutbox


class Command(BaseCommand):
    help = "Report aggregate marketplace email states for operators. Does not send or modify email."

    def handle(self, *args, **options):
        rows = EmailOutbox.objects
        counts = dict(rows.values("state").annotate(total=Count("pk")).values_list("state", "total"))
        for state in DeliveryState:
            self.stdout.write(f"{state.value}: {counts.get(state, 0)}")
        oldest = rows.filter(state__in=(DeliveryState.PENDING, DeliveryState.RETRY, DeliveryState.SENDING)).aggregate(
            oldest=Min("created_at"),
        )["oldest"]
        if oldest:
            self.stdout.write(f"Oldest undelivered intent created: {oldest.isoformat()}")
        for code, total in (rows.filter(state=DeliveryState.FAILED).values("last_error_code")
                            .annotate(total=Count("pk")).values_list("last_error_code", "total")):
            self.stdout.write(f"Failure category {code}: {total}")
