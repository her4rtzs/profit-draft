"""GET /api/member/me/: one payload for the member home (profile, membership,
recent check-ins, paid invoices). Read-only and scoped to the caller."""

import base64
import binascii
from datetime import timedelta

from django.db import OperationalError, ProgrammingError
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import NotFound
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.billing.models import Payment, PaymentClaim, Subscription
from apps.billing.services import (
    claim_includes_registration_fee,
    has_paid_registration_fee,
    payment_claims_qs,
)
from apps.finance.models import ManualPayment
from apps.finance.services import has_manual_payment_void_columns, manual_payments_qs
from apps.membership.models import Attendance, Enrollment, MemberProfile
from apps.membership.services import PLAN_DAYS

from .permissions import MemberAccess, TrialAllowedMemberAccess


PHOTO_PREFIX = "data:image/jpeg;base64,"
MAX_PHOTO_CHARS = 260_000  # about 190 KB of image
AVATAR_PRESET_IDS = frozenset({"av-1", "av-2", "av-3", "av-4", "av-5", "av-6"})


def _current_plan_key(profile):
    """Return the member's plan key from the newest real payment record.

    GCash approvals and desk payments create Enrollment rows, not Subscription
    rows, so the portal must also read approved claims and manual payments.
    """
    subscription = (
        Subscription.objects.filter(member=profile)
        .exclude(plan="")
        .order_by("-created_at", "-id")
        .first()
    )
    if subscription and subscription.plan:
        return subscription.plan.strip().lower()

    candidates = []
    claim = (
        payment_claims_qs().filter(
            member=profile, status=PaymentClaim.Status.APPROVED
        )
        .exclude(plan="")
        .order_by("-reviewed_at", "-created_at", "-id")
        .first()
    )
    if claim and claim.plan:
        candidates.append((claim.reviewed_at or claim.created_at, claim.plan))
    try:
        manual = (
            manual_payments_qs(active_only=True)
            .filter(member=profile)
            .exclude(plan="")
            .order_by("-created_at", "-id")
            .first()
        )
    except (OperationalError, ProgrammingError):
        manual = None
    if manual and manual.plan:
        candidates.append((manual.created_at, manual.plan))
    if not candidates:
        return None
    return max(candidates, key=lambda item: item[0])[1].strip().lower()


def _clean_photo(value):
    """Return a safe JPEG data URL, preset avatar ID, "" to clear it, or None when invalid."""
    if value == "":
        return ""
    if not isinstance(value, str):
        return None
    if value in AVATAR_PRESET_IDS:
        return value
    if not value.startswith(PHOTO_PREFIX) or len(value) > MAX_PHOTO_CHARS:
        return None
    try:
        raw = base64.b64decode(value[len(PHOTO_PREFIX):], validate=True)
    except (binascii.Error, ValueError):
        return None
    return value if raw[:3] == b"\xff\xd8\xff" else None  # JPEG magic bytes


def _sanitize_onboarding(raw):
    """Sanitize member onboarding fields into a bounded dict."""
    if not isinstance(raw, dict):
        return None
    goals = raw.get("goals")
    if isinstance(goals, list):
        clean_goals = [str(g).strip()[:60] for g in goals if str(g).strip()][:10]
    else:
        clean_goals = []
    return {
        "goals": clean_goals,
        "experience_level": str(raw.get("experience_level") or "").strip()[:40],
        "best_time": str(raw.get("best_time") or "").strip()[:40],
        "height_cm": str(raw.get("height_cm") or "").strip()[:20],
        "weight_kg": str(raw.get("weight_kg") or "").strip()[:20],
        "health_notes": str(raw.get("health_notes") or "").strip()[:500],
        "emergency_name": str(raw.get("emergency_name") or "").strip()[:120],
        "emergency_phone": str(raw.get("emergency_phone") or "").strip()[:30],
        "completed": bool(raw.get("completed", True)),
    }


class MemberMeView(APIView):
    permission_classes = [TrialAllowedMemberAccess]

    def patch(self, request):
        """Members may update their own name, avatar/photo, phone, address, and onboarding info."""
        import re
        from django.core.exceptions import ValidationError as DjangoValidationError
        from apps.membership.services import validate_full_name

        profile = MemberProfile.objects.filter(user=request.user).first()
        if profile is None:
            raise NotFound("No member profile.")
        fields = []
        user_fields = []
        if "name" in request.data:
            try:
                first, last = validate_full_name(request.data.get("name"))
            except DjangoValidationError as exc:
                return Response({"detail": exc.messages[0]}, status=status.HTTP_400_BAD_REQUEST)
            request.user.first_name = first
            request.user.last_name = last
            user_fields.extend(["first_name", "last_name"])
        if "photo" in request.data:
            photo = _clean_photo(request.data.get("photo"))
            if photo is None:
                return Response({"detail": "Send a JPEG photo under 190 KB."}, status=status.HTTP_400_BAD_REQUEST)
            profile.photo_data = photo
            fields.append("photo_data")
            request.user.avatar_data = photo
            user_fields.append("avatar_data")
        for key, limit in (("phone", 30), ("address", 255)):
            if key in request.data:
                value = str(request.data.get(key) or "").strip()
                if len(value) > limit:
                    return Response({"detail": f"{key} is too long."}, status=status.HTTP_400_BAD_REQUEST)
                if key == "phone" and value:
                    digits = re.sub(r"\D", "", value)
                    if not (10 <= len(digits) <= 13):
                        return Response(
                            {"detail": "Enter a valid mobile number (10 to 13 digits)."},
                            status=status.HTTP_400_BAD_REQUEST,
                        )
                setattr(profile, key, value)
                fields.append(key)
        if "onboarding" in request.data:
            cleaned = _sanitize_onboarding(request.data.get("onboarding"))
            if cleaned is None:
                return Response({"detail": "Invalid onboarding payload."}, status=status.HTTP_400_BAD_REQUEST)
            profile.onboarding_data = cleaned
            fields.append("onboarding_data")
        if not fields and not user_fields:
            return Response({"detail": "Nothing to update."}, status=status.HTTP_400_BAD_REQUEST)
        if user_fields:
            request.user.save(update_fields=list(dict.fromkeys(user_fields)))
        if fields:
            profile.save(update_fields=list(dict.fromkeys(fields)))
        return Response({
            "name": f"{request.user.first_name} {request.user.last_name}".strip(),
            "photo": profile.photo_data or getattr(request.user, "avatar_data", "") or "",
            "phone": profile.phone,
            "address": profile.address,
            "onboarding": profile.onboarding_data or {},
        })

    def get(self, request):
        profile = MemberProfile.objects.filter(user=request.user).first()
        if profile is None:
            raise NotFound("No member profile.")

        # Fetch last 90 days of attendance for streak/weekly calculations,
        # but only send the most recent 30 to the client for the list display.
        today = timezone.localdate()
        # Monday of the current ISO week (Mon=0 … Sun=6 in isoweekday)
        week_monday = today - timedelta(days=today.isoweekday() - 1)

        all_visits = list(
            Attendance.objects.filter(member=profile)
            .order_by("-check_in_date")
            .values_list("check_in_date", flat=True)[:90]
        )
        # Streak: consecutive days ending today (or yesterday if not yet checked in today)
        visit_set = set(all_visits)
        start_day = today if today in visit_set else today - timedelta(days=1)
        streak = 0
        for i in range(90):
            d = start_day - timedelta(days=i)
            if d in visit_set:
                streak += 1
            else:
                break

        # Weekly visits: distinct check-in dates in the current ISO week (Mon–Sun)
        weekly_visits = sum(1 for d in visit_set if d >= week_monday)

        visits_for_display = all_visits[:30]
        latest_enrollment = (
            Enrollment.objects.filter(member=profile)
            .order_by("-end_date", "-created_at")
            .first()
        )
        all_payments = list(
            Payment.objects.select_related("subscription")
            .filter(subscription__member=profile)
            .order_by("-created_at")[:30]
        )
        latest_payment = all_payments[0] if all_payments else None

        plan_key = _current_plan_key(profile)
        plan_name = plan_key.title() if plan_key else "No active plan"
        start_date = latest_enrollment.start_date if latest_enrollment else None
        end_date = profile.expiry_date or (latest_enrollment.end_date if latest_enrollment else None)
        if plan_key and plan_key in PLAN_DAYS:
            duration_days = PLAN_DAYS[plan_key]
        elif latest_enrollment and latest_enrollment.end_date and latest_enrollment.start_date:
            duration_days = max(1, (latest_enrollment.end_date - latest_enrollment.start_date).days)
        else:
            duration_days = None

        remaining_days = max(0, (end_date - today).days) if end_date else 0
        raw_status = profile.membership_status
        if raw_status == MemberProfile.MembershipStatus.TRIAL:
            effective_status = "TRIAL"
        elif raw_status == MemberProfile.MembershipStatus.PENDING and not end_date:
            effective_status = "PENDING"
        elif end_date and end_date < today:
            effective_status = "EXPIRED"
        elif raw_status == MemberProfile.MembershipStatus.EXPIRED:
            effective_status = "EXPIRED"
        elif end_date and (end_date - today).days <= 7:
            effective_status = "EXPIRING_SOON"
        else:
            effective_status = "ACTIVE"

        if effective_status == "EXPIRING_SOON":
            try:
                from apps.notifications.services import send_expiring_membership_notifications

                send_expiring_membership_notifications(member=profile, today=today)
            except Exception:
                pass

        user = request.user
        full_name = f"{user.first_name} {user.last_name}".strip()
        onboarding = profile.onboarding_data or {}

        claim_status = {
            PaymentClaim.Status.PENDING_REVIEW: "Pending",
            PaymentClaim.Status.APPROVED: "Confirmed",
            PaymentClaim.Status.REJECTED: "Rejected",
            PaymentClaim.Status.VOIDED: "Voided",
        }
        payment_history = [{
            "_sort": p.created_at.timestamp(),
            "reference": f"PF-{p.pk:06d}",
            "date": timezone.localdate(p.created_at).isoformat(),
            "createdAt": p.created_at.isoformat() if p.created_at else "",
            "method": "Online",
            "status": p.status,
            "reason": "",
            "plan": (p.subscription.plan.title() if p.subscription and p.subscription.plan else "Membership"),
            "durationDays": PLAN_DAYS.get((p.subscription.plan or "").lower()) if p.subscription else None,
            "amount_centavos": p.amount_centavos,
            "amountFormatted": f"₱{p.amount_centavos / 100:,.2f}",
        } for p in all_payments]
        payment_history += [{
            "_sort": c.created_at.timestamp(),
            "reference": f"G-{c.pk:06d}",
            "date": timezone.localdate(c.created_at).isoformat(),
            "createdAt": c.created_at.isoformat() if c.created_at else "",
            "method": "GCash",
            "status": claim_status.get(c.status, c.status),
            "reason": c.reject_reason if c.status in (PaymentClaim.Status.REJECTED, PaymentClaim.Status.VOIDED) else "",
            "plan": (
                f"{c.plan.title()} + Reg. Fee"
                if c.plan and claim_includes_registration_fee(c)
                else (c.plan.title() if c.plan else "Membership")
            ),
            "durationDays": PLAN_DAYS.get(c.plan) if c.plan else None,
            "amount_centavos": c.amount_centavos,
            "amountFormatted": f"₱{c.amount_centavos / 100:,.2f}",
        } for c in payment_claims_qs().filter(member=profile).order_by("-created_at", "-id")[:30]]
        has_void_cols = has_manual_payment_void_columns()
        try:
            manual_rows = list(manual_payments_qs().filter(member=profile).order_by("-paid_on", "-id")[:30])
        except (OperationalError, ProgrammingError):
            manual_rows = []
        payment_history += [{
            "_sort": mp.created_at.timestamp(),
            "reference": f"D-{mp.pk:06d}",
            "date": mp.paid_on.isoformat(),
            "createdAt": mp.created_at.isoformat() if mp.created_at else "",
            "method": "GCash" if mp.method == ManualPayment.Method.GCASH else "Cash",
            "status": "Voided" if (has_void_cols and mp.status == ManualPayment.Status.VOIDED) else "Paid",
            "reason": mp.void_reason if (has_void_cols and mp.status == ManualPayment.Status.VOIDED) else "",
            "plan": "Registration Fee" if mp.plan == "registration_fee" else (mp.plan.replace("_", " ").title() if mp.plan else "Membership"),
            "durationDays": PLAN_DAYS.get(mp.plan) if mp.plan else None,
            "amount_centavos": mp.amount_centavos,
            "amountFormatted": f"₱{mp.amount_centavos / 100:,.2f}",
        } for mp in manual_rows]
        payment_history.sort(key=lambda row: (row["date"], row["_sort"]), reverse=True)
        for row in payment_history:
            row.pop("_sort", None)

        latest_payment_status = (
            payment_history[0]["status"].upper()
            if payment_history
            else (latest_payment.status if latest_payment else "NONE")
        )

        return Response({
            "user": {
                "name": full_name, "email": user.email,
                "phone": profile.phone, "address": profile.address,
                "photo": profile.photo_data or getattr(user, "avatar_data", "") or "",
                "memberId": f"M{202600 + profile.pk}",
                "onboarding": onboarding,
                "onboardingCompleted": bool(onboarding.get("completed")),
            },
            "membership": {
                "plan": plan_key,
                "planName": plan_name,
                "status": effective_status,
                "rawStatus": raw_status,
                "trialEndsAt": profile.trial_ends_at.isoformat() if profile.trial_ends_at else None,
                "expiringSoon": effective_status == "EXPIRING_SOON",
                "startDate": start_date.isoformat() if start_date else None,
                "endDate": end_date.isoformat() if end_date else None,
                "expiry": end_date.isoformat() if end_date else None,
                "durationDays": duration_days,
                "remainingDays": remaining_days,
                "paymentStatus": latest_payment_status,
                "registrationFeePaid": has_paid_registration_fee(profile),
            },
            # attendance: YYYY-MM-DD strings (localdate) — no UTC shift on the client
            "attendance": [{"date": d.isoformat(), "location": "Gym check-in"} for d in visits_for_display],
            # streak/weekly are pre-computed server-side so the client doesn't
            # have to recalculate from an incomplete 30-record window
            "streak": streak,
            "weeklyVisits": weekly_visits,
            "payments": payment_history,
        })


class MemberCheckInView(APIView):
    """POST /api/member/check-in/: self check-in for the authenticated member."""
    permission_classes = [MemberAccess]

    def post(self, request):
        from django.core.exceptions import ValidationError as DjangoValidationError
        from apps.membership.services import check_in_member

        profile = MemberProfile.objects.filter(user=request.user).first()
        if profile is None:
            raise NotFound("No member profile.")
        try:
            record = check_in_member(profile, recorded_by=request.user)
        except DjangoValidationError as exc:
            return Response(
                {"detail": " ".join(exc.messages)},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response({
            "status": "ok",
            "attendance": {
                "date": record.check_in_date.isoformat(),
                "location": "Gym check-in",
            },
        })


class MemberDeactivationRequestView(APIView):
    """POST /api/member/deactivation-request/: notify active Owners that a member requested deactivation.

    Users and members are never hard-deleted (Golden Rule 10); Owners review and deactivate
    so payment and attendance history stay intact for the Financial Dashboard.
    """

    permission_classes = [TrialAllowedMemberAccess]

    def post(self, request):
        from django.contrib.auth import get_user_model
        from apps.notifications.models import Notification
        from apps.notifications.services import notify, notify_many

        if getattr(request.user, "role", "") != "MEMBER":
            return Response(
                {"detail": "Only member accounts can submit a member deactivation request."},
                status=status.HTTP_403_FORBIDDEN,
            )

        profile = MemberProfile.objects.filter(user=request.user).first()
        if profile is None:
            raise NotFound("No member profile.")

        raw_reason = request.data.get("reason", "") if isinstance(request.data, dict) else ""
        if raw_reason is None:
            raw_reason = ""
        if not isinstance(raw_reason, str):
            return Response({"detail": "Reason must be text."}, status=status.HTTP_400_BAD_REQUEST)
        reason = raw_reason.strip()
        if len(reason) > 300:
            return Response({"detail": "Reason must be 300 characters or less."}, status=status.HTTP_400_BAD_REQUEST)

        member_code = f"M{202600 + profile.pk}"
        owner_body = f"Member {member_code} requested account deactivation."
        if reason:
            owner_body += f" Reason: {reason}"

        User = get_user_model()
        owners = list(User.objects.filter(role="OWNER", is_active=True))
        if owners:
            notify_many(
                owners,
                "Account deactivation request",
                kind=Notification.Kind.MEMBERSHIP,
                body=owner_body,
                link=f"members?q={member_code}",
            )

        notify(
            request.user,
            "Deactivation request received",
            kind=Notification.Kind.MEMBERSHIP,
            body="Your request has been sent to the gym owner. Past payment and attendance records remain intact for gym bookkeeping.",
            link="dashboard#settings",
        )

        return Response({
            "status": "requested",
            "detail": "Your account deactivation request has been sent to the gym owner.",
        })
