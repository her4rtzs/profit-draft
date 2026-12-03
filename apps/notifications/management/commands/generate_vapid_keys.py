"""Generate a fresh VAPID key pair for Web Push environment configuration."""

import base64

from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from django.core.management.base import BaseCommand
from py_vapid import Vapid


class Command(BaseCommand):
    help = "Generate single-line VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY values for .env and Vercel."

    def handle(self, *args, **options):
        vapid = Vapid()
        vapid.generate_keys()
        raw_public = vapid.public_key.public_bytes(
            encoding=Encoding.X962,
            format=PublicFormat.UncompressedPoint,
        )
        raw_private = vapid.private_key.private_numbers().private_value.to_bytes(32, "big")
        public_b64 = base64.urlsafe_b64encode(raw_public).rstrip(b"=").decode("ascii")
        private_b64 = base64.urlsafe_b64encode(raw_private).rstrip(b"=").decode("ascii")
        # Verify py_vapid parses the single-line key identically before printing.
        Vapid.from_string(private_b64)
        self.stdout.write("Add these to your local .env and Vercel Environment Variables (keep private key secret):")
        self.stdout.write(f"VAPID_PUBLIC_KEY={public_b64}")
        self.stdout.write(f"VAPID_PRIVATE_KEY={private_b64}")
        self.stdout.write("VAPID_SUBJECT=mailto:noreply@functionalfitnessgym.site")
