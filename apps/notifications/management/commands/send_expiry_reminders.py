"""Send 7-day membership expiry notifications (and Web Push alerts) cleanly."""

from django.core.management.base import BaseCommand

from apps.notifications.services import send_expiring_membership_notifications


class Command(BaseCommand):
    help = "Notify active members whose gym membership expires within the next 7 days."

    def add_arguments(self, parser):
        parser.add_argument(
            "--days",
            type=int,
            default=7,
            help="Lookahead window in days (default: 7).",
        )

    def handle(self, *args, **options):
        days = max(1, int(options.get("days") or 7))
        sent = send_expiring_membership_notifications(days=days)
        self.stdout.write(self.style.SUCCESS(f"Sent {sent} membership expiry reminder(s)."))
