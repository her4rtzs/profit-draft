"""Tests for Web Push (VAPID), push preferences, 7-day expiry reminders, schedule push alerts, and session refresh."""

import json
from datetime import time, timedelta
from types import SimpleNamespace
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from pywebpush import WebPushException
from rest_framework.test import APIClient

from apps.announcements.models import Announcement
from apps.announcements.services import publish
from apps.billing.models import PaymentClaim
from apps.membership.models import MemberProfile
from apps.notifications.models import Notification, PushSubscription
from apps.notifications.push import format_push_message
from apps.notifications.services import (
    notify,
    send_expiring_membership_notifications,
)
from apps.trainers.models import TrainerAssignment, TrainerProfile, TrainerSession

User = get_user_model()
PASS = "Sup3r-secret-pass"
VAPID_SETTINGS = {
    "VAPID_PUBLIC_KEY": "BTestPublicKeyForProFitUnitTests1234567890",
    "VAPID_PRIVATE_KEY": "test-private-key",
    "VAPID_SUBJECT": "mailto:noreply@functionalfitnessgym.site",
}


class PushSubscriptionAndSessionRefreshTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.member = User.objects.create_user(
            username="m@gym.test", email="m@gym.test", password=PASS, role="MEMBER"
        )
        self.profile = MemberProfile.objects.create(
            user=self.member,
            membership_status=MemberProfile.MembershipStatus.TRIAL,
            trial_ends_at=timezone.now() + timedelta(days=7),
        )
        self.other = User.objects.create_user(
            username="other@gym.test", email="other@gym.test", password=PASS, role="MEMBER"
        )
        self.inactive = User.objects.create_user(
            username="off@gym.test",
            email="off@gym.test",
            password=PASS,
            role="MEMBER",
            is_active=False,
        )

    def test_session_refresh_extends_session_for_active_user_only(self):
        self.assertEqual(self.api.post("/api/auth/refresh/", {}, format="json").status_code, 401)
        self.api.force_authenticate(user=self.inactive)
        # SessionMiddleware + force_authenticate on plain Django view requires client.force_login
        client = self.client
        client.force_login(self.member)
        res = client.post("/api/auth/refresh/", {}, content_type="application/json")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["user"]["email"], "m@gym.test")
        self.assertEqual(body["expires_in"], 3 * 24 * 60 * 60)

    @override_settings(**VAPID_SETTINGS)
    def test_subscribe_unsubscribe_preference_and_isolation(self):
        self.assertIn(self.api.get("/api/push/config/").status_code, (401, 403))
        self.api.force_authenticate(user=self.inactive)
        self.assertEqual(self.api.get("/api/push/config/").status_code, 403)

        self.api.force_authenticate(user=self.member)
        sub_payload = {
            "subscription": {
                "endpoint": "https://push.example.test/sub/device-1",
                "keys": {"p256dh": "p256dh-key-1", "auth": "auth-key-1"},
            },
            "language": "tl",
        }
        res = self.api.post("/api/push/subscribe/", sub_payload, format="json")
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.json()["language"], "tl")

        cfg = self.api.get("/api/push/config/?endpoint=https://push.example.test/sub/device-1")
        self.assertEqual(cfg.status_code, 200)
        self.assertTrue(cfg.json()["enabled"])
        self.assertEqual(cfg.json()["public_key"], VAPID_SETTINGS["VAPID_PUBLIC_KEY"])
        self.assertTrue(cfg.json()["subscribed"])
        self.assertEqual(cfg.json()["language"], "tl")

        # Another user cannot delete this subscription
        self.api.force_authenticate(user=self.other)
        unsub_other = self.api.post(
            "/api/push/unsubscribe/",
            {"endpoint": "https://push.example.test/sub/device-1"},
            format="json",
        )
        self.assertEqual(unsub_other.status_code, 200)
        self.assertEqual(unsub_other.json()["removed"], 0)
        self.assertTrue(PushSubscription.objects.filter(user=self.member).exists())

        # Updating preference switches language cleanly
        self.api.force_authenticate(user=self.member)
        pref = self.api.post("/api/push/preference/", {"language": "en"}, format="json")
        self.assertEqual(pref.status_code, 200)
        self.assertEqual(
            PushSubscription.objects.get(user=self.member).language,
            PushSubscription.Language.ENGLISH,
        )

    def test_logout_removes_push_subscription(self):
        PushSubscription.objects.create(
            user=self.member,
            endpoint="https://push.example.test/sub/logout-1",
            p256dh="k",
            auth="a",
            language="en",
        )
        self.client.force_login(self.member)
        res = self.client.post(
            "/api/auth/logout/",
            data=json.dumps({"push_endpoint": "https://push.example.test/sub/logout-1"}),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200)
        self.assertFalse(PushSubscription.objects.filter(user=self.member).exists())


@override_settings(**VAPID_SETTINGS)
class WebPushDeliveryAndTriggersTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.owner = User.objects.create_user(
            username="owner@gym.test", email="owner@gym.test", password=PASS, role="OWNER",
            first_name="Gym", last_name="Owner",
        )
        self.trainer_user = User.objects.create_user(
            username="coach@gym.test", email="coach@gym.test", password=PASS, role="TRAINER",
            first_name="Coach", last_name="Alex",
        )
        self.trainer = TrainerProfile.objects.create(user=self.trainer_user)
        self.member_en = User.objects.create_user(
            username="en@gym.test", email="en@gym.test", password=PASS, role="MEMBER",
            first_name="Juan", last_name="DelaCruz",
        )
        self.member_tl = User.objects.create_user(
            username="tl@gym.test", email="tl@gym.test", password=PASS, role="MEMBER",
            first_name="Maria", last_name="Santos",
        )
        self.profile_en = MemberProfile.objects.create(
            user=self.member_en,
            membership_status=MemberProfile.MembershipStatus.ACTIVE,
            expiry_date=timezone.localdate() + timedelta(days=7),
        )
        self.profile_tl = MemberProfile.objects.create(
            user=self.member_tl,
            membership_status=MemberProfile.MembershipStatus.ACTIVE,
            expiry_date=timezone.localdate() + timedelta(days=30),
        )
        TrainerAssignment.objects.create(member=self.profile_tl, trainer=self.trainer, assigned_by=self.owner)
        PushSubscription.objects.create(
            user=self.member_en,
            endpoint="https://push.example.test/en",
            p256dh="p1",
            auth="a1",
            language="en",
        )
        PushSubscription.objects.create(
            user=self.member_tl,
            endpoint="https://push.example.test/tl",
            p256dh="p2",
            auth="a2",
            language="tl",
        )

    def test_taglish_and_english_payload_formatting(self):
        note = Notification(
            recipient=self.member_tl,
            kind=Notification.Kind.ANNOUNCEMENT,
            title="New announcement: Holiday Hours",
            body="Open at 8 AM.",
            link="member-home.html#announcements",
        )
        tl_msg = format_push_message(note, "tl")
        en_msg = format_push_message(note, "en")
        self.assertEqual(tl_msg["title"], "ProFit")
        self.assertEqual(tl_msg["icon"], "/logo.jpg")
        self.assertIn("May bagong announcement", tl_msg["body"])
        self.assertEqual(tl_msg["url"], "/dashboard#announcements")
        self.assertEqual(en_msg["title"], "ProFit")
        self.assertEqual(en_msg["icon"], "/logo.jpg")
        self.assertIn("New announcement", en_msg["body"])

    @mock.patch("apps.notifications.push._dispatch_webpush")
    def test_7_day_expiry_announcement_payment_schedule_and_trainer_message_pushes(self, dispatch):
        # 1. 7-day expiring membership alert (and idempotency)
        sent = send_expiring_membership_notifications(days=7)
        self.assertEqual(sent, 1)
        self.assertEqual(send_expiring_membership_notifications(days=7), 0)
        self.assertEqual(dispatch.call_count, 1)
        first_payload = json.loads(dispatch.call_args_list[0].kwargs["data"])
        self.assertEqual(first_payload["title"], "ProFit")
        self.assertEqual(first_payload["icon"], "/logo.jpg")
        self.assertIn("7 days", first_payload["body"])

        # 2. Payment confirmed / rejected push
        dispatch.reset_mock()
        claim = PaymentClaim.objects.create(
            member=self.profile_tl,
            plan="monthly",
            amount_centavos=80000,
            reference_number="1234567890123",
            proof_link="https://drive.google.com/file/d/abc/view",
        )
        self.api.force_authenticate(user=self.owner)
        res_ok = self.api.post(f"/api/staff/claims/{claim.pk}/approve/")
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(dispatch.call_count, 1)
        pay_payload = json.loads(dispatch.call_args.kwargs["data"])
        self.assertEqual(pay_payload["title"], "ProFit")
        self.assertIn("Approved na ang GCash payment mo", pay_payload["body"])

        # 3. Announcement push
        dispatch.reset_mock()
        ann = Announcement.objects.create(
            title="New Equipment",
            message="Squat racks added.",
            audience=Announcement.Audience.EVERYONE,
            created_by=self.owner,
        )
        publish(ann)
        self.assertGreaterEqual(dispatch.call_count, 2)

        # 4. Schedule change (update & delete) + 5. Trainer message
        dispatch.reset_mock()
        session = TrainerSession.objects.create(
            trainer=self.trainer,
            name="HIIT",
            day_of_week=1,
            start_time="07:00",
        )
        self.api.force_authenticate(user=self.trainer_user)
        self.assertEqual(
            self.api.patch(f"/api/trainer/schedule/sessions/{session.pk}/", {"room": "Studio B"}, format="json").status_code,
            200,
        )
        self.assertEqual(
            self.api.post("/api/trainer/schedule/note/", {"session_name": "HIIT", "note": "Bring towel!"}, format="json").status_code,
            200,
        )
        self.assertEqual(
            self.api.delete(f"/api/trainer/schedule/sessions/{session.pk}/").status_code,
            200,
        )
        self.assertGreaterEqual(dispatch.call_count, 3)

    @mock.patch("apps.notifications.push._dispatch_webpush")
    def test_gone_410_push_subscription_is_removed_without_raising(self, dispatch):
        err = WebPushException("Gone")
        err.response = SimpleNamespace(status_code=410)
        dispatch.side_effect = err

        note = notify(self.member_en, "Test Push", body="Check alert.")
        self.assertIsNotNone(note)
        self.assertFalse(PushSubscription.objects.filter(user=self.member_en).exists())

    def test_generate_vapid_keys_and_load_signer_and_push_test_endpoint(self):
        from io import StringIO
        from django.core.management import call_command
        from apps.notifications.push import _load_vapid_signer

        out = StringIO()
        call_command("generate_vapid_keys", stdout=out)
        lines = out.getvalue().splitlines()
        pub_line = next(l for l in lines if l.startswith("VAPID_PUBLIC_KEY="))
        priv_line = next(l for l in lines if l.startswith("VAPID_PRIVATE_KEY="))
        pub_key = pub_line.split("=", 1)[1].strip()
        priv_key = priv_line.split("=", 1)[1].strip()
        self.assertTrue(len(pub_key) > 40)
        self.assertNotIn("\n", priv_key)

        signer = _load_vapid_signer(priv_key)
        pem_escaped = signer.private_pem().decode("utf-8").strip().replace("\n", "\\n")
        signer_from_pem = _load_vapid_signer(pem_escaped)
        self.assertIsNotNone(signer_from_pem.private_key)

        # Also verify pywebpush HTTP signing/encryption payload against a mocked requests.post
        with override_settings(
            VAPID_PUBLIC_KEY=pub_key,
            VAPID_PRIVATE_KEY=priv_key,
            VAPID_SUBJECT="mailto:noreply@functionalfitnessgym.site",
        ):
            from cryptography.hazmat.primitives.asymmetric import ec
            from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
            import base64

            client_key = ec.generate_private_key(ec.SECP256R1())
            p256dh = base64.urlsafe_b64encode(
                client_key.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
            ).rstrip(b"=").decode("ascii")
            auth_b64 = base64.urlsafe_b64encode(b"0123456789abcdef").rstrip(b"=").decode("ascii")

            sub = PushSubscription.objects.get(user=self.member_tl)
            sub.p256dh = p256dh
            sub.auth = auth_b64
            sub.save()

            self.api.force_authenticate(user=self.member_tl)
            with mock.patch("requests.post") as mock_post:
                mock_post.return_value = SimpleNamespace(status_code=201, text="", headers={})
                res = self.api.post("/api/push/test/", {"delay": 0}, format="json")
                self.assertEqual(res.status_code, 200, res.content)
                self.assertEqual(res.json()["sent"], 1)
                self.assertEqual(mock_post.call_count, 1)
                headers = mock_post.call_args.kwargs.get("headers", {})
                self.assertIn("Authorization", headers)
                self.assertIn("vapid ", headers["Authorization"].lower())
