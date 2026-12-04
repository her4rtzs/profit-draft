"""Owner can void a desk payment with a reason; payment rows are never edited or deleted."""

import datetime

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.finance.models import ManualPayment
from apps.finance.services import monthly_summary, record_desk_payment, revenue_analytics
from apps.membership.models import MemberProfile

User = get_user_model()
PASSWORD = "Sup3r-secret-pass"


class PaymentVoidTests(TestCase):
    def setUp(self):
        self.api = APIClient()
        self.owner = User.objects.create_user(username="o@gym.test", email="o@gym.test", password=PASSWORD, role="OWNER")
        self.cashier = User.objects.create_user(username="c@gym.test", email="c@gym.test", password=PASSWORD, role="CASHIER")
        member_user = User.objects.create_user(username="m@gym.test", email="m@gym.test", password=PASSWORD, role="MEMBER")
        self.member = MemberProfile.objects.create(user=member_user)
        self.payment = ManualPayment.objects.create(
            member=self.member,
            plan="monthly",
            method="CASH",
            amount_centavos=80_000,
            paid_on=timezone.localdate(),
            recorded_by=self.owner,
        )
        self.detail_url = f"/api/staff/payments/{self.payment.pk}/"
        self.void_url = f"/api/staff/payments/{self.payment.pk}/void/"

    def test_patch_and_delete_are_disallowed(self):
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.patch(self.detail_url, {"method": "GCASH"}, format="json").status_code, 405)
        self.assertEqual(self.api.delete(self.detail_url).status_code, 405)
        self.assertTrue(ManualPayment.objects.filter(pk=self.payment.pk).exists())

    def test_owner_void_reduces_membership_days_and_expires_when_zero_left(self):
        today = timezone.localdate()
        self.member.membership_status = MemberProfile.MembershipStatus.ACTIVE
        self.member.expiry_date = today + datetime.timedelta(days=30)
        self.member.save(update_fields=["membership_status", "expiry_date"])

        self.api.force_authenticate(self.owner)
        res = self.api.post(self.void_url, {"reason": "Wrong plan recorded"}, format="json")
        self.assertEqual(res.status_code, 200, res.content)
        self.assertEqual(res.data["status"], ManualPayment.Status.VOIDED)
        self.assertEqual(res.data["void_reason"], "Wrong plan recorded")

        self.payment.refresh_from_db()
        self.assertEqual(self.payment.status, ManualPayment.Status.VOIDED)
        self.assertEqual(self.payment.void_reason, "Wrong plan recorded")
        self.assertEqual(self.payment.voided_by, self.owner)
        self.assertIsNotNone(self.payment.voided_at)

        self.member.refresh_from_db()
        self.assertEqual(self.member.expiry_date, today)
        self.assertEqual(self.member.membership_status, MemberProfile.MembershipStatus.EXPIRED)

    def test_voiding_renewal_keeps_remaining_days_active(self):
        today = timezone.localdate()
        self.member.membership_status = MemberProfile.MembershipStatus.ACTIVE
        self.member.expiry_date = today + datetime.timedelta(days=15)
        self.member.save(update_fields=["membership_status", "expiry_date"])

        renewal = record_desk_payment(
            member=self.member,
            plan="monthly",
            method=ManualPayment.Method.CASH,
            recorded_by=self.owner,
        )
        self.member.refresh_from_db()
        self.assertEqual(self.member.expiry_date, today + datetime.timedelta(days=45))

        self.api.force_authenticate(self.owner)
        res = self.api.post(f"/api/staff/payments/{renewal.pk}/void/", {"reason": "Duplicate 800 cash"}, format="json")
        self.assertEqual(res.status_code, 200, res.content)

        self.member.refresh_from_db()
        self.assertEqual(self.member.expiry_date, today + datetime.timedelta(days=15))
        self.assertEqual(self.member.membership_status, MemberProfile.MembershipStatus.ACTIVE)

        # Voiding a second time must be rejected and not subtract another 30 days.
        res_again = self.api.post(f"/api/staff/payments/{renewal.pk}/void/", {"reason": "Again"}, format="json")
        self.assertEqual(res_again.status_code, 400)
        self.member.refresh_from_db()
        self.assertEqual(self.member.expiry_date, today + datetime.timedelta(days=15))

    def test_blank_reason_and_double_void_rejected(self):
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.post(self.void_url, {"reason": "   "}, format="json").status_code, 400)
        self.assertEqual(self.api.post(self.void_url, {}, format="json").status_code, 400)
        self.assertEqual(self.api.post(self.void_url, {"reason": "Duplicate entry"}, format="json").status_code, 200)
        self.assertEqual(self.api.post(self.void_url, {"reason": "Void again"}, format="json").status_code, 400)

    def test_cashier_cannot_void_and_unknown_is_404(self):
        self.api.force_authenticate(self.cashier)
        self.assertEqual(self.api.post(self.void_url, {"reason": "Test"}, format="json").status_code, 403)
        self.payment.refresh_from_db()
        self.assertEqual(self.payment.status, ManualPayment.Status.PAID)

        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.post("/api/staff/payments/99999/void/", {"reason": "Missing"}, format="json").status_code, 404)

    def test_voided_payment_excluded_from_revenue_and_cashier_overview(self):
        today = timezone.localdate()
        self.api.force_authenticate(self.owner)
        self.assertEqual(self.api.post(self.void_url, {"reason": "Entered twice"}, format="json").status_code, 200)

        summary = monthly_summary(year=today.year, month=today.month)
        self.assertEqual(summary["total_centavos"], 0)
        self.assertEqual(summary["payment_count"], 0)

        analytics = revenue_analytics(period="month", year=today.year)
        self.assertEqual(analytics["total"], 0)

        overview = self.api.get("/api/staff/cashier/overview/")
        self.assertEqual(overview.status_code, 200)
        self.assertEqual(overview.data["collected_today_centavos"], 0)
        self.assertEqual(overview.data["payments_today_count"], 0)

    def test_voided_gcash_reference_can_be_reused(self):
        gcash_pay = record_desk_payment(
            member=self.member,
            plan="monthly",
            method=ManualPayment.Method.GCASH,
            reference_number="1234567890123",
            recorded_by=self.owner,
        )
        self.api.force_authenticate(self.owner)
        res = self.api.post(f"/api/staff/payments/{gcash_pay.pk}/void/", {"reason": "Wrong member"}, format="json")
        self.assertEqual(res.status_code, 200, res.content)

        replacement = record_desk_payment(
            member=self.member,
            plan="monthly",
            method=ManualPayment.Method.GCASH,
            reference_number="1234567890123",
            recorded_by=self.owner,
        )
        self.assertEqual(replacement.status, ManualPayment.Status.PAID)
        self.assertEqual(replacement.reference_number, "1234567890123")

    def test_pre_migration_fallback_avoids_500(self):
        from unittest.mock import patch

        today = timezone.localdate()
        self.api.force_authenticate(self.owner)
        with patch("apps.finance.services.has_manual_payment_void_columns", return_value=False), \
             patch("api.staff.has_manual_payment_void_columns", return_value=False), \
             patch("api.member.has_manual_payment_void_columns", return_value=False):
            res_list = self.api.get("/api/staff/payments/")
            self.assertEqual(res_list.status_code, 200)
            self.assertEqual(res_list.data[0]["status"], ManualPayment.Status.PAID)

            res_void = self.api.post(self.void_url, {"reason": "Test"}, format="json")
            self.assertEqual(res_void.status_code, 400)

            summary = monthly_summary(year=today.year, month=today.month)
            self.assertEqual(summary["total_centavos"], 80_000)

            self.api.force_authenticate(self.member.user)
            res_me = self.api.get("/api/member/me/")
            self.assertEqual(res_me.status_code, 200)
            self.assertEqual(res_me.data["membership"]["paymentStatus"], "PAID")

