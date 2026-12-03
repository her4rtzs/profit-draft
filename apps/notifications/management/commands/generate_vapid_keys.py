"""Generate a fresh VAPID key pair for Web Push environment configuration."""

import base64

from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from django.core.management.base import BaseCommand
from py_vapid import Vapid


class Command(BaseCommand):
    help = "Generate VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY values to paste into .env / Vercel."

    def handle(self, *args, **options):
        vapid = Vapid()
        vapid.generate_keys()
        raw_public = vapid.public_key.public_bytes(
            encoding=Encoding.X962,
            format=PublicFormat.UncompressedPoint,
        )
        public_b64 = base64.urlsafe_b64encode(raw_public).rstrip(b"=").decode("ascii")
        private_pem = vapid.private_pem().decode("utf-8").strip().replace("\n", "\\n")
        self.stdout.write("Add these to your local .env and Vercel Environment Variables (keep private key secret):")
        self.stdout.write(f"VAPID_PUBLIC_KEY={public_b64}")
        self.stdout.write(f'VAPID_PRIVATE_KEY="{private_pem}"')
        self.stdout.write("VAPID_SUBJECT=mailto:noreply@functionalfitnessgym.site")
