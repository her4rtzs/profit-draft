"""Billing services (Module 2).

The payment gateway is gone. These helpers only maintain the status of old
``Payment`` rows kept for history; nothing here calls an external API.
"""

from django.db import connection
from django.utils import timezone

from apps.membership.models import MemberProfile
from apps.membership.services import renew_member
from apps.notifications.models import Notification
from apps.notifications.services import notify

from .models import Payment, PaymentClaim, Subscription

_BILLING_SCHEMA_CACHE = {}


def has_claim_is_student_column() -> bool:
    """True once billing/0007 (PaymentClaim.is_student) is applied."""
    key = (connection.alias, str(connection.settings_dict.get("NAME") or ""), "paymentclaim.is_student")
    if _BILLING_SCHEMA_CACHE.get(key) is True:
        return True
    try:
        with connection.cursor() as cursor:
            cols = {
                c.name
                for c in connection.introspection.get_table_description(
                    cursor, PaymentClaim._meta.db_table
                )
            }
        has_col = "is_student" in cols
        if has_col:
            _BILLING_SCHEMA_CACHE[key] = True
        return has_col
    except Exception:
        return False


def payment_claims_qs(queryset=None):
    """Return a PaymentClaim queryset safe before and after billing/0007 is applied."""
    qs = PaymentClaim.objects.all() if queryset is None else queryset
    return qs if has_claim_is_student_column() else qs.defer("is_student")


def claim_includes_registration_fee(claim) -> bool:
    """True if a PaymentClaim's server-computed amount includes the registration fee."""
    if claim is None or not getattr(claim, "plan", ""):
        return False
    try:
        from apps.finance.services import get_addon_price_centavos, get_plan_price_centavos

        has_st = has_claim_is_student_column()
        is_st = bool(getattr(claim, "is_student", False)) if has_st else False
        plan_price = get_plan_price_centavos(claim.plan, is_student=is_st)
        reg_fee = get_addon_price_centavos("registration_fee", is_student=is_st)
        return reg_fee > 0 and claim.amount_centavos >= plan_price + reg_fee
    except Exception:
        return False


def has_paid_registration_fee(member) -> bool:
    """True if the member has a settled cash registration fee or an approved GCash claim that included it."""
    if member is None:
        return False
    try:
        from apps.finance.models import ManualPayment
        from apps.finance.services import has_manual_payment_void_columns

        mp_qs = ManualPayment.objects.filter(member=member, plan="registration_fee")
        if has_manual_payment_void_columns():
            mp_qs = mp_qs.exclude(status=ManualPayment.Status.VOIDED)
        if mp_qs.exists():
            return True
    except Exception:
        pass
    try:
        for c in payment_claims_qs().filter(member=member, status=PaymentClaim.Status.APPROVED):
            if claim_includes_registration_fee(c):
                return True
    except Exception:
        pass
    return False


def mark_payment_paid(payment):
    """Mark a historical payment PAID; a settled payment is left untouched."""
    if payment.status in (Payment.Status.PAID, Payment.Status.FAILED):
        return payment
    payment.status = Payment.Status.PAID
    payment.updated_at = timezone.now()
    payment.save(update_fields=["status", "updated_at"])
    return payment


def mark_payment_failed(payment):
    """Mark a historical payment FAILED; a settled payment is left untouched."""
    if payment.status in (Payment.Status.PAID, Payment.Status.FAILED):
        return payment
    payment.status = Payment.Status.FAILED
    payment.updated_at = timezone.now()
    payment.save(update_fields=["status", "updated_at"])
    return payment


def activate_paid_payment(payment):
    """Activate the membership for an already-settled historical payment.

    Paying early keeps the days left on the current membership.
    """
    sub = payment.subscription
    member = MemberProfile.objects.select_for_update().get(pk=sub.member_id)
    today = timezone.localdate()
    start = member.expiry_date if member.expiry_date and member.expiry_date >= today else today
    if sub.plan:
        renew_member(member, sub.plan, created_by=member.user, start_date=start)
    sub.status = Subscription.Status.ACTIVE
    sub.save(update_fields=["status", "updated_at"])
    member.refresh_from_db()
    if member.user_id:
        body = (
            f"Your {sub.plan} plan is active until {member.expiry_date:%b %d, %Y}."
            if sub.plan and member.expiry_date
            else "Your ProFit membership is now active."
        )
        notify(
            member.user,
            "Membership active",
            kind=Notification.Kind.MEMBERSHIP,
            body=body,
            link="member-home.html",
        )
