"""Finance services (Module 3).

Business logic lives here. Money is always integer centavos (PHP 800.00 = 80000).
Prices match the plan list the staff UI shows.
"""

import re

from django.core.exceptions import ValidationError
from django.db import DatabaseError, connection, transaction
from django.db.models import Sum
from django.utils import timezone

from apps.membership.models import MemberProfile
from apps.membership.services import renew_member, rollback_membership_days

from apps.notifications.models import Notification
from apps.notifications.services import notify
from .models import ManualPayment, PlanPrice

PLAN_PRICE_CENTAVOS = {
    "daily": 8_000,
    "monthly": 80_000,
    "quarterly": 210_000,
    "annual": 750_000,
}

PLAN_DAYS = {
    "daily": 1,
    "monthly": 30,
    "quarterly": 90,
    "annual": 365,
}

ADDON_PRICE_CENTAVOS = {
    "registration_fee": 30_000,   # ₱300 one-time new member fee
    "coaching_session": 13_000,   # ₱130 per coaching session
    "coaching_monthly": 60_000,   # ₱600 monthly coaching
    "boxing_session": 30_000,     # ₱300 per Boxing & Muay Thai session
    "boxing_10": 280_000,         # ₱2,800 monthly (10 sessions)
    "treadmill_monthly": 50_000,  # ₱500 monthly treadmill
}

ADDON_LABELS = {
    "registration_fee": "Registration Fee",
    "coaching_session": "Coaching (Per Session)",
    "coaching_monthly": "Coaching (Monthly)",
    "boxing_session": "Boxing & Muay Thai (Per Session)",
    "boxing_10": "Boxing & Muay Thai (10 Sessions)",
    "treadmill_monthly": "Monthly Treadmill",
}


def get_addon_prices_centavos():
    """Return live add-on & registration fee prices in centavos, falling back to defaults."""
    prices = dict(ADDON_PRICE_CENTAVOS)
    try:
        for row in PlanPrice.objects.filter(plan__in=list(prices.keys())):
            if row.price_centavos and row.price_centavos > 0:
                prices[row.plan] = int(row.price_centavos)
    except DatabaseError:
        pass
    return prices


def get_addon_student_prices_centavos():
    """Return optional student prices in centavos for add-ons ({item: int | None})."""
    prices = {k: None for k in ADDON_PRICE_CENTAVOS}
    try:
        for row in PlanPrice.objects.filter(plan__in=list(prices.keys())):
            if row.student_price_centavos and row.student_price_centavos > 0:
                prices[row.plan] = int(row.student_price_centavos)
    except DatabaseError:
        pass
    return prices


def get_addon_price_centavos(item, *, is_student=False):
    """Return the live server-side price in centavos for an add-on or registration fee."""
    prices = get_addon_prices_centavos()
    if item not in prices:
        raise ValidationError("Unknown add-on item.")
    if is_student:
        st_val = get_addon_student_prices_centavos().get(item)
        if st_val and st_val > 0:
            return st_val
    return prices[item]


def update_addon_prices(addons_pesos, *, student_addons_pesos=None, updated_by=None):
    """Persist Owner-updated add-on / registration fee prices (whole pesos -> centavos)."""
    if not isinstance(addons_pesos, dict) or not addons_pesos:
        return get_addon_prices_centavos()
    cleaned = {}
    for key, raw_val in addons_pesos.items():
        item = str(key or "").strip().lower()
        if item not in ADDON_PRICE_CENTAVOS:
            raise ValidationError(f"Unknown add-on item: {item}")
        if raw_val in (None, ""):
            continue
        try:
            pesos = int(raw_val)
        except (TypeError, ValueError) as exc:
            raise ValidationError(f"Enter a whole peso amount for {ADDON_LABELS[item]}.") from exc
        if pesos < 1 or pesos > 500_000:
            raise ValidationError(f"Price for {ADDON_LABELS[item]} must be between 1 and 500,000 pesos.")
        cleaned[item] = pesos * 100
    cleaned_student = {}
    if isinstance(student_addons_pesos, dict):
        for key, raw_val in student_addons_pesos.items():
            item = str(key or "").strip().lower()
            if item not in ADDON_PRICE_CENTAVOS:
                raise ValidationError(f"Unknown add-on item: {item}")
            if raw_val in (None, ""):
                cleaned_student[item] = None
                continue
            try:
                spesos = int(raw_val)
            except (TypeError, ValueError) as exc:
                raise ValidationError(f"Enter a whole peso student amount for {ADDON_LABELS[item]}.") from exc
            if spesos < 1 or spesos > 500_000:
                raise ValidationError(f"Student price for {ADDON_LABELS[item]} must be between 1 and 500,000 pesos.")
            cleaned_student[item] = spesos * 100
    with transaction.atomic():
        for item, centavos in cleaned.items():
            defaults = {"price_centavos": centavos, "updated_by": updated_by}
            if item in cleaned_student:
                defaults["student_price_centavos"] = cleaned_student[item]
            try:
                PlanPrice.objects.update_or_create(plan=item, defaults=defaults)
            except DatabaseError as exc:
                raise ValidationError(
                    "Student price column is not in the database yet. Run 'python manage.py migrate' and try again."
                ) from exc
    return get_addon_prices_centavos()


def record_addon_payment(*, member, item, method, recorded_by, paid_on=None, reference_number=None, is_student=False):
    """Record a desk payment for Registration Fee or Coaching/Add-on without changing expiry."""
    if item not in ADDON_PRICE_CENTAVOS:
        raise ValidationError("Unknown add-on item.")
    if method not in ManualPayment.Method.values:
        raise ValidationError("Unknown payment method.")
    reference = ""
    if method == ManualPayment.Method.GCASH:
        reference = normalize_gcash_reference(reference_number)
        if reference_in_use(reference):
            raise ValidationError("This GCash reference number is already in use.")
    today = timezone.localdate()
    with transaction.atomic():
        profile = MemberProfile.objects.select_for_update().get(pk=member.pk)
        payment = ManualPayment.objects.create(
            member=profile,
            plan=item,
            method=method,
            amount_centavos=get_addon_price_centavos(item, is_student=bool(is_student)),
            reference_number=reference if method == ManualPayment.Method.GCASH else None,
            paid_on=paid_on or today,
            recorded_by=recorded_by,
        )
        notify(
            profile.user,
            f"{ADDON_LABELS[item]} recorded",
            kind=Notification.Kind.MEMBERSHIP,
            body=f"Your {ADDON_LABELS[item]} payment has been recorded.",
            link="member-home.html",
        )
    return payment


def get_plan_prices_centavos():
    """Return live plan prices in centavos, falling back to defaults if unset."""
    prices = dict(PLAN_PRICE_CENTAVOS)
    try:
        for row in PlanPrice.objects.all():
            if row.plan in prices and row.price_centavos > 0:
                prices[row.plan] = int(row.price_centavos)
    except DatabaseError:
        pass
    return prices


def get_student_plan_prices_centavos():
    """Return optional student plan prices in centavos ({plan: int | None})."""
    student_prices = {k: None for k in PLAN_PRICE_CENTAVOS}
    try:
        for row in PlanPrice.objects.all():
            if row.plan in student_prices and row.student_price_centavos and row.student_price_centavos > 0:
                student_prices[row.plan] = int(row.student_price_centavos)
    except DatabaseError:
        pass
    return student_prices


def get_plan_price_centavos(plan, *, is_student=False):
    """Return the live server-side price in centavos for one plan (regular or student)."""
    prices = get_plan_prices_centavos()
    if plan not in prices:
        raise ValidationError("Unknown plan.")
    if is_student:
        student_val = get_student_plan_prices_centavos().get(plan)
        if student_val and student_val > 0:
            return student_val
    return prices[plan]


GCASH_REFERENCE_RE = re.compile(r"^\d{10,13}$")


def normalize_gcash_reference(raw):
    """Return the digits-only GCash reference, or raise if it is not 10-13 digits."""
    digits = str(raw or "").replace(" ", "")
    if not GCASH_REFERENCE_RE.fullmatch(digits):
        raise ValidationError(
            "Enter a 10 to 13 digit GCash reference number. Spaces are okay."
        )
    return digits


_FINANCE_SCHEMA_CACHE = {}


def has_manual_payment_void_columns() -> bool:
    """True once finance/0005 (status, void_reason, voided_by, voided_at) is applied."""
    key = (
        connection.alias,
        str(connection.settings_dict.get("NAME") or ""),
        "manualpayment.status",
    )
    if _FINANCE_SCHEMA_CACHE.get(key) is True:
        return True
    try:
        with connection.cursor() as cursor:
            cols = {
                c.name
                for c in connection.introspection.get_table_description(
                    cursor, ManualPayment._meta.db_table
                )
            }
        has_col = "status" in cols
        if has_col:
            _FINANCE_SCHEMA_CACHE[key] = True
        return has_col
    except Exception:
        return False


def manual_payments_qs(queryset=None, *, active_only=False):
    """Return a ManualPayment queryset safe before and after finance/0005 is applied."""
    qs = ManualPayment.objects.all() if queryset is None else queryset
    if has_manual_payment_void_columns():
        return qs.filter(status=ManualPayment.Status.PAID) if active_only else qs
    return qs.defer("status", "void_reason", "voided_by", "voided_at")


def reference_in_use(reference):
    """True when a live claim or non-voided desk payment already uses this reference."""
    from apps.billing.models import PaymentClaim

    return PaymentClaim.objects.filter(
        reference_number=reference,
        status__in=(PaymentClaim.Status.PENDING_REVIEW, PaymentClaim.Status.APPROVED),
    ).exists() or manual_payments_qs(active_only=True).filter(
        method=ManualPayment.Method.GCASH,
        reference_number=reference,
    ).exists()


def void_desk_payment(*, payment, voided_by, reason):
    """Mark a settled desk payment voided with a required reason (never deleted)."""
    if not has_manual_payment_void_columns():
        raise ValidationError(
            "Voiding payments requires applying the latest database migration first."
        )
    cleaned_reason = str(reason or "").strip()
    if not cleaned_reason:
        raise ValidationError("Enter a reason for voiding this payment.")
    if len(cleaned_reason) > 300:
        raise ValidationError("Void reason must be 300 characters or less.")

    with transaction.atomic():
        locked = ManualPayment.objects.select_for_update().get(pk=payment.pk)
        if locked.status == ManualPayment.Status.VOIDED:
            raise ValidationError("This payment is already voided.")
        locked.status = ManualPayment.Status.VOIDED
        locked.void_reason = cleaned_reason
        locked.voided_by = voided_by
        locked.voided_at = timezone.now()
        locked.save(update_fields=["status", "void_reason", "voided_by", "voided_at"])
        rollback_membership_days(locked.member, locked.plan)
    return locked


def update_plan_prices(prices_pesos, *, student_prices_pesos=None, updated_by=None):
    """Persist Owner-updated regular and optional student plan prices (whole pesos -> centavos)."""
    if not isinstance(prices_pesos, dict) or not prices_pesos:
        raise ValidationError("Provide at least one plan price to update.")
    cleaned = {}
    for key, raw_val in prices_pesos.items():
        plan = str(key or "").strip().lower()
        if plan not in PLAN_PRICE_CENTAVOS:
            raise ValidationError(f"Unknown plan: {plan}")
        try:
            pesos = int(raw_val)
        except (TypeError, ValueError) as exc:
            raise ValidationError(f"Enter a whole peso amount for {plan}.") from exc
        if pesos < 1 or pesos > 500_000:
            raise ValidationError(f"Price for {plan} must be between 1 and 500,000 pesos.")
        cleaned[plan] = pesos * 100

    cleaned_student = {}
    if isinstance(student_prices_pesos, dict):
        for key, raw_val in student_prices_pesos.items():
            plan = str(key or "").strip().lower()
            if plan not in PLAN_PRICE_CENTAVOS:
                raise ValidationError(f"Unknown plan: {plan}")
            if raw_val in (None, ""):
                cleaned_student[plan] = None
                continue
            try:
                spesos = int(raw_val)
            except (TypeError, ValueError) as exc:
                raise ValidationError(f"Enter a whole peso student amount for {plan}.") from exc
            if spesos < 1 or spesos > 500_000:
                raise ValidationError(f"Student price for {plan} must be between 1 and 500,000 pesos.")
            cleaned_student[plan] = spesos * 100

    with transaction.atomic():
        for plan, centavos in cleaned.items():
            defaults = {"price_centavos": centavos, "updated_by": updated_by}
            if plan in cleaned_student:
                defaults["student_price_centavos"] = cleaned_student[plan]
            try:
                PlanPrice.objects.update_or_create(plan=plan, defaults=defaults)
            except DatabaseError as exc:
                raise ValidationError(
                    "Student price column is not in the database yet. Run 'python manage.py migrate' and try again."
                ) from exc
    return get_plan_prices_centavos()


def _approved_claims():
    """GCash claims counted on the date staff approved them."""
    from apps.billing.models import PaymentClaim

    return PaymentClaim.objects.filter(
        status=PaymentClaim.Status.APPROVED, reviewed_at__isnull=False
    )


def record_desk_payment(*, member, plan, method, recorded_by, paid_on=None, reference_number=None, is_student=False):
    """Record a settled desk payment and renew the membership in one transaction.

    The new period starts on the current expiry when the membership is still
    running, so paying early does not lose the days left. That matches the
    renewal rule in the staff UI. Otherwise it starts today.
    """
    if plan not in PLAN_PRICE_CENTAVOS:
        raise ValidationError("Unknown plan.")
    if method not in ManualPayment.Method.values:
        raise ValidationError("Unknown payment method.")

    reference = ""
    if method == ManualPayment.Method.GCASH:
        reference = normalize_gcash_reference(reference_number)
        if reference_in_use(reference):
            raise ValidationError("This GCash reference number is already in use.")

    today = timezone.localdate()
    with transaction.atomic():
        profile = MemberProfile.objects.select_for_update().get(pk=member.pk)
        start = (
            profile.expiry_date
            if profile.expiry_date and profile.expiry_date >= today
            else today
        )
        payment = ManualPayment.objects.create(
            member=profile,
            plan=plan,
            method=method,
            amount_centavos=get_plan_price_centavos(plan, is_student=bool(is_student)),
            reference_number=reference if method == ManualPayment.Method.GCASH else None,
            paid_on=paid_on or today,
            recorded_by=recorded_by,
        )
        renew_member(profile, plan, created_by=recorded_by, start_date=start)
        profile.refresh_from_db()
        notify(
            profile.user,
            "Membership renewed",
            kind=Notification.Kind.MEMBERSHIP,
            body=f"Your {plan} plan is active until {profile.expiry_date:%b %d, %Y}.",
            link="member-home.html",
        )
    return payment


def monthly_summary(year, month):
    """Totals for one calendar month: desk payments plus PAID online payments."""
    from apps.billing.models import Payment as OnlinePayment

    desk = manual_payments_qs(active_only=True).filter(
        paid_on__year=year,
        paid_on__month=month,
    )
    online = OnlinePayment.objects.filter(
        status=OnlinePayment.Status.PAID,
        created_at__year=year,
        created_at__month=month,
    )
    claims = _approved_claims().filter(reviewed_at__year=year, reviewed_at__month=month)

    desk_total = desk.aggregate(t=Sum("amount_centavos"))["t"] or 0
    online_total = online.aggregate(t=Sum("amount_centavos"))["t"] or 0
    claim_total = claims.aggregate(t=Sum("amount_centavos"))["t"] or 0

    by_method = {
        row["method"]: row["total"]
        for row in desk.values("method").annotate(total=Sum("amount_centavos"))
    }
    if online_total:
        by_method["ONLINE"] = online_total
    if claim_total:
        by_method["GCASH"] = by_method.get("GCASH", 0) + claim_total

    by_plan = {
        row["plan"]: row["total"]
        for row in desk.values("plan").annotate(total=Sum("amount_centavos"))
    }

    return {
        "year": year,
        "month": month,
        "total_centavos": desk_total + online_total + claim_total,
        "desk_centavos": desk_total,
        "online_centavos": online_total,
        "claim_centavos": claim_total,
        "payment_count": desk.count() + online.count() + claims.count(),
        "by_method": by_method,
        "by_plan": by_plan,
    }


def revenue_analytics(*, period="month", year=None, anchor_date=None, offset=0):
    """Aggregate settled payments into buckets for dashboard chart visualization.

    Returns structured buckets with exact revenue in PHP, peak, total,
    and range labels.
    """
    from datetime import date, timedelta
    from django.db.models import F
    from apps.billing.models import Payment as OnlinePayment

    today = timezone.localdate()
    if year is None:
        year = today.year
    else:
        try:
            year = int(year)
        except (ValueError, TypeError):
            year = today.year

    try:
        offset = int(offset or 0)
    except (ValueError, TypeError):
        offset = 0

    if anchor_date is None:
        anchor_date = today
    elif isinstance(anchor_date, str):
        try:
            anchor_date = date.fromisoformat(anchor_date[:10])
        except (ValueError, TypeError):
            anchor_date = today

    period = (period or "month").lower()
    if period not in ("days", "week", "month", "year"):
        period = "month"

    buckets = []

    if period == "month":
        desk = manual_payments_qs(active_only=True).filter(paid_on__year=year)
        online = OnlinePayment.objects.filter(
            status=OnlinePayment.Status.PAID,
            created_at__year=year,
        )
        desk_by_m = {
            r["m"]: r["total"]
            for r in desk.values(m=F("paid_on__month")).annotate(total=Sum("amount_centavos"))
        }
        online_by_m = {
            r["m"]: r["total"]
            for r in online.values(m=F("created_at__month")).annotate(total=Sum("amount_centavos"))
        }
        claims_by_m = {
            r["m"]: r["total"]
            for r in _approved_claims().filter(reviewed_at__year=year)
            .values(m=F("reviewed_at__month")).annotate(total=Sum("amount_centavos"))
        }

        month_labels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        month_titles = [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December"
        ]
        for m in range(1, 13):
            centavos = desk_by_m.get(m, 0) + online_by_m.get(m, 0) + claims_by_m.get(m, 0)
            val = centavos / 100.0
            buckets.append({
                "key": f"{year}-{m:02d}",
                "label": month_labels[m - 1],
                "title": f"{month_titles[m - 1]} {year}",
                "value": val,
                "formatted": f"₱{val:,.2f}" if val > 0 else "₱0",
            })
        range_label = f"Jan to Dec {year}"

    elif period == "year":
        start_year = year - 4
        end_year = year
        desk = manual_payments_qs(active_only=True).filter(
            paid_on__year__gte=start_year,
            paid_on__year__lte=end_year,
        )
        online = OnlinePayment.objects.filter(
            status=OnlinePayment.Status.PAID,
            created_at__year__gte=start_year,
            created_at__year__lte=end_year,
        )
        desk_by_y = {
            r["y"]: r["total"]
            for r in desk.values(y=F("paid_on__year")).annotate(total=Sum("amount_centavos"))
        }
        online_by_y = {
            r["y"]: r["total"]
            for r in online.values(y=F("created_at__year")).annotate(total=Sum("amount_centavos"))
        }
        claims_by_y = {
            r["y"]: r["total"]
            for r in _approved_claims().filter(
                reviewed_at__year__gte=start_year, reviewed_at__year__lte=end_year
            ).values(y=F("reviewed_at__year")).annotate(total=Sum("amount_centavos"))
        }

        for y in range(start_year, end_year + 1):
            centavos = desk_by_y.get(y, 0) + online_by_y.get(y, 0) + claims_by_y.get(y, 0)
            val = centavos / 100.0
            buckets.append({
                "key": str(y),
                "label": str(y),
                "title": f"Year {y}",
                "value": val,
                "formatted": f"₱{val:,.2f}" if val > 0 else "₱0",
            })
        range_label = f"{start_year} to {end_year}"

    elif period == "week":
        target_date = anchor_date + timedelta(weeks=offset)
        monday = target_date - timedelta(days=target_date.weekday())
        sunday = monday + timedelta(days=6)

        desk = manual_payments_qs(active_only=True).filter(
            paid_on__gte=monday,
            paid_on__lte=sunday,
        )
        online = OnlinePayment.objects.filter(
            status=OnlinePayment.Status.PAID,
            created_at__date__gte=monday,
            created_at__date__lte=sunday,
        )
        desk_by_d = {
            r["d"]: r["total"]
            for r in desk.values(d=F("paid_on")).annotate(total=Sum("amount_centavos"))
        }
        online_by_d = {
            r["d"]: r["total"]
            for r in online.values(d=F("created_at__date")).annotate(total=Sum("amount_centavos"))
        }
        claims_by_d = {
            r["d"]: r["total"]
            for r in _approved_claims().filter(reviewed_at__date__gte=monday, reviewed_at__date__lte=sunday)
            .values(d=F("reviewed_at__date")).annotate(total=Sum("amount_centavos"))
        }

        day_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        for i in range(7):
            cur = monday + timedelta(days=i)
            centavos = desk_by_d.get(cur, 0) + online_by_d.get(cur, 0) + claims_by_d.get(cur, 0)
            val = centavos / 100.0
            buckets.append({
                "key": cur.isoformat(),
                "label": day_names[i],
                "title": cur.strftime("%A, %b %d, %Y"),
                "value": val,
                "formatted": f"₱{val:,.2f}" if val > 0 else "₱0",
            })
        range_label = f"Week of {monday.strftime('%b %d')} - {sunday.strftime('%b %d, %Y')}"

    elif period == "days":
        end_d = anchor_date + timedelta(days=offset * 14)
        start_d = end_d - timedelta(days=13)

        desk = manual_payments_qs(active_only=True).filter(
            paid_on__gte=start_d,
            paid_on__lte=end_d,
        )
        online = OnlinePayment.objects.filter(
            status=OnlinePayment.Status.PAID,
            created_at__date__gte=start_d,
            created_at__date__lte=end_d,
        )
        desk_by_d = {
            r["d"]: r["total"]
            for r in desk.values(d=F("paid_on")).annotate(total=Sum("amount_centavos"))
        }
        online_by_d = {
            r["d"]: r["total"]
            for r in online.values(d=F("created_at__date")).annotate(total=Sum("amount_centavos"))
        }
        claims_by_d = {
            r["d"]: r["total"]
            for r in _approved_claims().filter(reviewed_at__date__gte=start_d, reviewed_at__date__lte=end_d)
            .values(d=F("reviewed_at__date")).annotate(total=Sum("amount_centavos"))
        }

        for i in range(14):
            cur = start_d + timedelta(days=i)
            centavos = desk_by_d.get(cur, 0) + online_by_d.get(cur, 0) + claims_by_d.get(cur, 0)
            val = centavos / 100.0
            buckets.append({
                "key": cur.isoformat(),
                "label": cur.strftime("%b %d") if (i == 0 or cur.day == 1) else str(cur.day),
                "title": cur.strftime("%A, %b %d, %Y"),
                "value": val,
                "formatted": f"₱{val:,.2f}" if val > 0 else "₱0",
            })
        range_label = f"{start_d.strftime('%b %d')} - {end_d.strftime('%b %d, %Y')}"

    values = [b["value"] for b in buckets]
    total = sum(values)
    peak = max(values) if values else 0

    return {
        "period": period,
        "year": year,
        "offset": offset,
        "range_label": range_label,
        "currency": "PHP",
        "buckets": buckets,
        "total": total,
        "total_formatted": f"₱{total:,.2f}",
        "peak": peak,
        "empty": total == 0,
    }


_MAX_QR_DATA_URL_LEN = 1_350_000
_ALLOWED_QR_PREFIXES = (
    "data:image/png;base64,",
    "data:image/jpeg;base64,",
    "data:image/jpg;base64,",
    "data:image/webp;base64,",
)


def get_gcash_qr_data() -> str:
    """Return the Owner-configured GCash QR data URL, or '' to use the bundled default."""
    from .models import GcashQrSetting

    try:
        row = GcashQrSetting.objects.order_by("-updated_at", "-pk").first()
    except DatabaseError:
        return ""
    return (row.image_data or "") if row else ""


def update_gcash_qr(image_data, *, updated_by=None) -> str:
    """Save or clear the Owner-configured GCash QR data URL."""
    from .models import GcashQrSetting

    if image_data is None:
        cleaned = ""
    elif not isinstance(image_data, str):
        raise ValidationError("QR photo must be an image.")
    else:
        cleaned = image_data.strip()

    if cleaned:
        if not cleaned.startswith(_ALLOWED_QR_PREFIXES):
            raise ValidationError("Please upload a PNG, JPG, or WebP QR image.")
        if len(cleaned) > _MAX_QR_DATA_URL_LEN:
            raise ValidationError("That QR photo is too large. Please pick one under 900 KB.")

    try:
        row, _ = GcashQrSetting.objects.update_or_create(
            pk=1,
            defaults={"image_data": cleaned, "updated_by": updated_by},
        )
    except DatabaseError as exc:
        raise ValidationError(
            "Saving a custom QR photo requires applying the latest database migration first."
        ) from exc
    return row.image_data

