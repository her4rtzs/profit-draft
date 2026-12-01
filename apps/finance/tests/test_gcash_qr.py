"""Owner can update or reset the GCash payment QR photo; members and staff can read it."""

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.finance.models import GcashQrSetting

User = get_user_model()
PASSWORD = "Sup3r-secret-pass"
SAMPLE_QR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="


class GcashQrTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.owner = User.objects.create_user(username="o@gym.test", email="o@gym.test", password=PASSWORD, role="OWNER")
        self.cashier = User.objects.create_user(username="c@gym.test", email="c@gym.test", password=PASSWORD, role="CASHIER")
        self.member = User.objects.create_user(username="m@gym.test", email="m@gym.test", password=PASSWORD, role="MEMBER")

    def test_anonymous_cannot_read_or_update_qr(self):
        self.assertEqual(self.api.get("/api/gcash-qr/").status_code, 403)
        self.assertEqual(self.api.get("/api/staff/gcash-qr/").status_code, 403)
        self.assertEqual(self.api.patch("/api/staff/gcash-qr/", {"image_data": SAMPLE_QR}, format="json").status_code, 403)

    def test_only_owner_can_update_and_reset_qr(self):
        self.api.force_authenticate(self.cashier)
        self.assertEqual(self.api.patch("/api/staff/gcash-qr/", {"image_data": SAMPLE_QR}, format="json").status_code, 403)

        self.api.force_authenticate(self.member)
        self.assertEqual(self.api.patch("/api/staff/gcash-qr/", {"image_data": SAMPLE_QR}, format="json").status_code, 403)
        res = self.api.get("/api/gcash-qr/")
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.data["is_custom"])
        self.assertEqual(res.data["image_data"], "")

        self.api.force_authenticate(self.owner)
        res = self.api.patch("/api/staff/gcash-qr/", {"image_data": SAMPLE_QR}, format="json")
        self.assertEqual(res.status_code, 200, res.content)
        self.assertTrue(res.data["is_custom"])
        self.assertEqual(res.data["image_data"], SAMPLE_QR)
        self.assertEqual(GcashQrSetting.objects.count(), 1)

        self.api.force_authenticate(self.member)
        res = self.api.get("/api/gcash-qr/")
        self.assertEqual(res.status_code, 200)
        self.assertTrue(res.data["is_custom"])
        self.assertEqual(res.data["image_data"], SAMPLE_QR)

        self.api.force_authenticate(self.owner)
        res = self.api.delete("/api/staff/gcash-qr/")
        self.assertEqual(res.status_code, 200)
        self.assertFalse(res.data["is_custom"])
        self.assertEqual(res.data["image_data"], "")

    def test_invalid_or_oversized_qr_rejected(self):
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.patch("/api/staff/gcash-qr/", {"image_data": ""}, format="json").status_code, 400)
        self.assertEqual(
            self.api.patch("/api/staff/gcash-qr/", {"image_data": "https://evil.example/qr.png"}, format="json").status_code,
            400,
        )
        oversized = "data:image/png;base64," + ("A" * 1_400_000)
        self.assertEqual(self.api.patch("/api/staff/gcash-qr/", {"image_data": oversized}, format="json").status_code, 400)
