"""Trainer assignment rules: capacity, changes, removal, and requests. Views call these."""

from datetime import date as _date
import re

from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from django.db import connection, transaction
from django.utils import timezone

from apps.notifications.models import Notification
from apps.notifications.services import notify, notify_many

from .models import (
    DAY_ABBRS,
    STANDARD_SPECIALIZATIONS,
    SessionBooking,
    TrainerAssignment,
    TrainerProfile,
    TrainerRequest,
    TrainerSession,
)

KIND = Notification.Kind.TRAINER

_SCHEMA_CACHE = {}


def _db_cache_key(item: str) -> tuple:
    return (
        connection.alias,
        str(connection.settings_dict.get("NAME") or ""),
        item,
    )


def _table_has_column(model, column: str, cache_name: str) -> bool:
    key = _db_cache_key(cache_name)
    if _SCHEMA_CACHE.get(key) is True:
        return True
    try:
        with connection.cursor() as cursor:
            cols = {
                c.name
                for c in connection.introspection.get_table_description(
                    cursor, model._meta.db_table
                )
            }
        has_col = column in cols
        if has_col:
            _SCHEMA_CACHE[key] = True
        return has_col
    except Exception:
        return False


def has_trainer_phone_column() -> bool:
    return _table_has_column(TrainerProfile, "phone", "trainer_phone")


def has_trainer_status_column() -> bool:
    return _table_has_column(TrainerProfile, "status", "trainer_status")


def has_trainer_session_table() -> bool:
    key = _db_cache_key("trainer_session_table")
    if _SCHEMA_CACHE.get(key) is True:
        return True
    try:
        with connection.cursor() as cursor:
            tables = set(connection.introspection.table_names(cursor))
        exists = TrainerSession._meta.db_table in tables
        if exists:
            _SCHEMA_CACHE[key] = True
        return exists
    except Exception:
        return False


def has_trainer_session_date_column() -> bool:
    return _table_has_column(TrainerSession, "session_date", "trainer_session_date")


def has_trainer_config_columns() -> bool:
    return _table_has_column(TrainerProfile, "specializations", "trainer_config_cols")


def has_session_type_columns() -> bool:
    return _table_has_column(TrainerSession, "session_type", "trainer_session_type_cols")


def has_session_booking_table() -> bool:
    key = _db_cache_key("session_booking_table")
    if _SCHEMA_CACHE.get(key) is True:
        return True
    try:
        with connection.cursor() as cursor:
            tables = set(connection.introspection.table_names(cursor))
        exists = SessionBooking._meta.db_table in tables
        if exists:
            _SCHEMA_CACHE[key] = True
        return exists
    except Exception:
        return False


def defer_missing_trainer_fields(qs, prefix: str = ""):
    deferred = []
    if not has_trainer_phone_column():
        deferred.append(f"{prefix}phone")
    if not has_trainer_status_column():
        deferred.append(f"{prefix}status")
    if not has_trainer_config_columns():
        for col in (
            "specializations",
            "available_days",
            "available_start",
            "available_end",
            "offers_one_on_one",
            "offers_group",
            "session_capacity",
        ):
            deferred.append(f"{prefix}{col}")
    if not prefix and qs.model is TrainerSession:
        if not has_trainer_session_date_column():
            deferred.append("session_date")
        if not has_session_type_columns():
            deferred.extend(["session_type", "status"])
    return qs.defer(*deferred) if deferred else qs


def _name(user):
    return user.get_full_name() or user.username


def member_name(member):
    return _name(member.user)


def current_assignment(member):
    qs = (
        TrainerAssignment.objects.filter(member=member, ended_at__isnull=True)
        .select_related("trainer__user")
    )
    return defer_missing_trainer_fields(qs, prefix="trainer__").first()


def load(trainer):
    return TrainerAssignment.objects.filter(trainer=trainer, ended_at__isnull=True).count()


def has_room(trainer, *, ignore_member=None):
    qs = TrainerAssignment.objects.filter(trainer=trainer, ended_at__isnull=True)
    if ignore_member is not None:
        qs = qs.exclude(member=ignore_member)
    return qs.count() < trainer.max_members


def _unassignable_reason(trainer):
    """Return a clear message if this trainer cannot accept members right now."""
    if trainer is None:
        return "Trainer not found."
    user = getattr(trainer, "user", None)
    if user is None or not user.is_active:
        return "This trainer is pending activation or deactivated and cannot accept members."
    if has_trainer_status_column():
        status = getattr(trainer, "status", None)
        if status == TrainerProfile.Status.ON_LEAVE:
            return "This trainer is currently on leave and cannot accept members."
        if status and status != TrainerProfile.Status.ACTIVE:
            return "This trainer is not accepting members right now."
    if not trainer.is_active:
        return "This trainer is not accepting members right now."
    return None


def is_trainer_assignable(trainer):
    """True only when the trainer has an active user account and active status."""
    return _unassignable_reason(trainer) is None


def assign_trainer(member, trainer, *, actor):
    """Give a member a trainer, or change their trainer. The old assignment is ended, not deleted."""
    reason = _unassignable_reason(trainer)
    if reason:
        raise ValidationError(reason)
    current = current_assignment(member)
    if current and current.trainer_id == trainer.pk:
        raise ValidationError("This member already has that trainer.")
    if not has_room(trainer, ignore_member=member):
        raise ValidationError(f"{_name(trainer.user)} is at full capacity ({trainer.max_members} members).")

    previous = current.trainer if current else None
    with transaction.atomic():
        if current:
            current.ended_at = timezone.now()
            current.save(update_fields=["ended_at"])
        new = TrainerAssignment.objects.create(member=member, trainer=trainer, assigned_by=actor)
        if previous:
            notify(previous.user, f"{member_name(member)} was reassigned", kind=KIND,
                   body="They now train with another coach.", link="/trainer/members")
            body = f"Your trainer changed from {_name(previous.user)} to {_name(trainer.user)}."
        else:
            body = f"{_name(trainer.user)} is now your trainer."
        notify(member.user, "Trainer assignment updated", kind=KIND, body=body, link="/dashboard#membership")
        notify(trainer.user, f"New member: {member_name(member)}", kind=KIND,
               body="Check their goals in the trainer portal.", link="/trainer/members")
    return new


def remove_trainer(member, *, actor):
    current = current_assignment(member)
    if current is None:
        raise ValidationError("This member has no trainer to remove.")
    with transaction.atomic():
        current.ended_at = timezone.now()
        current.save(update_fields=["ended_at"])
        notify(member.user, "Trainer removed", kind=KIND,
               body=f"{_name(current.trainer.user)} is no longer your trainer.", link="/dashboard#membership")
        notify(current.trainer.user, f"{member_name(member)} is no longer assigned to you", kind=KIND,
               body="The member has been removed from your list.", link="/trainer/members")
    return current


def request_trainer(member, *, trainer=None, note=""):
    if TrainerRequest.objects.filter(member=member, status=TrainerRequest.Status.PENDING).exists():
        raise ValidationError("You already have a pending trainer request.")
    if trainer is not None:
        reason = _unassignable_reason(trainer)
        if reason:
            raise ValidationError(reason)
    with transaction.atomic():
        req = TrainerRequest.objects.create(member=member, trainer=trainer, note=note[:500])
        owners = get_user_model().objects.filter(role="OWNER", is_active=True)
        notify_many(list(owners), "New trainer request", kind=KIND,
                    body=f"{member_name(member)} asked for a trainer.", link="trainers.html")
    return req


def cancel_request(req):
    if req.status != TrainerRequest.Status.PENDING:
        raise ValidationError("Only a pending request can be cancelled.")
    req.status = TrainerRequest.Status.CANCELLED
    req.decided_at = timezone.now()
    req.save(update_fields=["status", "decided_at"])
    return req


def decide_request(req, *, approve, actor, trainer=None):
    if req.status != TrainerRequest.Status.PENDING:
        raise ValidationError("This request was already decided.")
    with transaction.atomic():
        if approve:
            chosen = trainer or req.trainer
            if chosen is None:
                raise ValidationError("Choose a trainer to approve this request.")
            assign_trainer(req.member, chosen, actor=actor)
            req.status = TrainerRequest.Status.APPROVED
        else:
            req.status = TrainerRequest.Status.DECLINED
            notify(req.member.user, "Trainer request declined", kind=KIND,
                   body="The gym could not match you with that trainer. Ask the front desk for options.",
                   link="/dashboard#membership")
        req.decided_by = actor
        req.decided_at = timezone.now()
        req.save(update_fields=["status", "decided_by", "decided_at"])
    return req


# ---------------------------------------------------------------------------
# Trainer Attendance Analytics (Single Source of Truth)
# ---------------------------------------------------------------------------
# Canonical definitions used across the Trainer Coach Dashboard and API:
# - scheduled:       Sessions or visits expected for that time bucket based on
#                    active assigned memberships/enrollments (at least checked_in).
# - checked_in:      Scheduled visits that have a recorded Attendance check-in
#                    (written by the Staff, Member, or Kiosk portals).
# - missed:          scheduled - checked_in (clamped so it is never negative).
# - attendance_rate: round((checked_in / scheduled) * 100, 1), or None (JSON null)
#                    when scheduled is 0.

MAX_ATTENDANCE_BUCKETS = 60

GRANULARITY_ALIASES = {
    "day": "day",
    "days": "day",
    "week": "week",
    "weeks": "week",
    "month": "month",
    "months": "month",
    "year": "year",
    "years": "year",
}

PERIOD_LABELS = {
    "day": "days",
    "week": "weeks",
    "month": "months",
    "year": "years",
}


def compute_attendance_bucket_metrics(checked_in: int, scheduled: int) -> dict:
    """Compute canonical ``checked_in``, ``scheduled``, ``missed``, and ``attendance_rate``.

    Definitions:
    - ``scheduled``: sessions or visits expected for the bucket.
    - ``checked_in``: scheduled visits that have a check-in record.
    - ``missed``: ``scheduled - checked_in``, never negative.
    - ``attendance_rate``: ``checked_in / scheduled * 100`` (rounded to 1 decimal),
      or ``None`` when ``scheduled`` is 0.
    """
    c = max(0, int(checked_in))
    s = max(c, int(scheduled))
    missed = max(0, s - c)
    rate = round((c / s) * 100, 1) if s > 0 else None
    return {
        "checked_in": c,
        "scheduled": s,
        "missed": missed,
        "attendance_rate": rate,
        "rate": rate,
    }


def _month_end_date(year: int, month: int):
    if month == 12:
        return timezone.datetime(year, 12, 31).date()
    return timezone.datetime(year, month + 1, 1).date() - timezone.timedelta(days=1)


def get_trainer_assigned_members(profile) -> tuple[set[int], list[dict]]:
    """Return ``(assigned_ids_set, assigned_members_list)`` for ``profile``.

    Shared by ``GET /api/trainer/attendance/``, ``GET /api/trainer/dashboard/``, and
    ``GET /api/trainer/members/`` so the frontend member dropdown and backend
    ``member_id`` validation always read from the exact same source.
    """
    if profile is None:
        return set(), []
    assignments = list(
        TrainerAssignment.objects.filter(trainer=profile, ended_at__isnull=True)
        .select_related("member__user")
        .order_by("member_id")
    )
    assigned_ids = {a.member_id for a in assignments}
    assigned_members = [
        {
            "id": a.member_id,
            "name": _name(a.member.user),
            "photo": getattr(a.member.user, "avatar_data", "") or "",
        }
        for a in assignments
    ]
    return assigned_ids, assigned_members


def build_trainer_attendance_series(
    *,
    assigned_ids: set[int],
    assigned_members: list[dict] | None = None,
    granularity_raw: str | None = None,
    from_raw: str | None = None,
    to_raw: str | None = None,
    member_raw: str | None = None,
) -> tuple[int, dict]:
    """Aggregate attendance buckets in Asia/Manila time from ``Attendance`` & ``MemberProfile``.

    Returns ``(http_status, payload_dict)``.
    - Enforces that ``member_raw`` belongs to ``assigned_ids`` (returns 403 otherwise).
    - Returns 400 only when ``member_raw`` is malformed (neither ``'all'`` nor a positive integer).
    - Uses ``Asia/Manila`` local dates and Monday-start weeks.
    - Caps bucket count at ``MAX_ATTENDANCE_BUCKETS`` (60), returning 400 if exceeded.
    """
    from apps.membership.models import Attendance, Enrollment, MemberProfile

    today = timezone.localdate()
    clean_gran = str(granularity_raw or "day").strip().rstrip("/").lower()
    granularity = GRANULARITY_ALIASES.get(clean_gran, "day")

    raw_member_str = str(member_raw or "all").strip().rstrip("/")
    if raw_member_str.lower() not in ("all", ""):
        try:
            mid = int(raw_member_str)
        except (ValueError, TypeError):
            return 400, {
                "detail": f"Malformed member_id '{raw_member_str}': expected a numeric member ID or 'all'."
            }
        if mid <= 0:
            return 400, {
                "detail": f"Malformed member_id '{raw_member_str}': expected a positive integer ID or 'all'."
            }
        if mid not in assigned_ids:
            return 403, {
                "detail": f"Member {mid} is not assigned to this trainer."
            }
        target_ids = {mid}
        member_filter: str | int = mid
    else:
        target_ids = set(assigned_ids)
        member_filter = "all"

    if granularity == "week":
        default_from = today - timezone.timedelta(days=55)
    elif granularity == "month":
        y, m = today.year, today.month - 5
        while m <= 0:
            m += 12
            y -= 1
        default_from = timezone.datetime(y, m, 1).date()
    elif granularity == "year":
        default_from = timezone.datetime(today.year - 2, 1, 1).date()
    else:
        default_from = today - timezone.timedelta(days=13)

    def _parse_date(val, fallback):
        if not val:
            return fallback
        s = str(val).strip().rstrip("/")
        try:
            return timezone.datetime.fromisoformat(s).date()
        except (ValueError, TypeError):
            pass
        try:
            return timezone.datetime.strptime(s, "%m/%d/%Y").date()
        except (ValueError, TypeError):
            return None

    from_date = _parse_date(from_raw, default_from)
    to_date = _parse_date(to_raw, today)
    if from_date is None or to_date is None:
        return 400, {"detail": "Pick a valid date range."}

    if from_date > to_date:
        from_date, to_date = to_date, from_date

    # Construct bucket windows first and enforce the bucket cap (~60)
    bucket_specs = []
    one_day = timezone.timedelta(days=1)

    if granularity == "day":
        total_days = (to_date - from_date).days + 1
        if total_days > MAX_ATTENDANCE_BUCKETS:
            return 400, {
                "detail": f"Date range is too large ({total_days} days; maximum {MAX_ATTENDANCE_BUCKETS} buckets allowed). Switch to Weeks or Months, or pick a shorter range."
            }
        cur = from_date
        while cur <= to_date:
            bucket_specs.append({
                "start": cur.isoformat(),
                "label": f"{cur.strftime('%b')} {cur.day}",
                "tooltip_label": f"{cur.strftime('%b')} {cur.day}, {cur.year}",
                "d_start": cur,
                "d_end": cur,
            })
            cur += one_day

    elif granularity == "week":
        # Weeks start on Monday (weekday() == 0)
        first_monday = from_date - timezone.timedelta(days=from_date.weekday())
        last_monday = to_date - timezone.timedelta(days=to_date.weekday())
        total_weeks = ((last_monday - first_monday).days // 7) + 1
        if total_weeks > MAX_ATTENDANCE_BUCKETS:
            return 400, {
                "detail": f"Date range is too large ({total_weeks} weeks; maximum {MAX_ATTENDANCE_BUCKETS} buckets allowed). Switch to Months or Years, or pick a shorter range."
            }
        cur_mon = first_monday
        while cur_mon <= to_date:
            cur_sun = cur_mon + timezone.timedelta(days=6)
            w_start = max(from_date, cur_mon)
            w_end = min(to_date, cur_sun)
            bucket_specs.append({
                "start": cur_mon.isoformat(),
                "label": f"{cur_mon.strftime('%b')} {cur_mon.day}",
                "tooltip_label": f"{cur_mon.strftime('%b')} {cur_mon.day} – {cur_sun.strftime('%b')} {cur_sun.day}, {cur_sun.year}",
                "d_start": w_start,
                "d_end": w_end,
            })
            cur_mon += timezone.timedelta(days=7)

    elif granularity == "month":
        total_months = (to_date.year - from_date.year) * 12 + (to_date.month - from_date.month) + 1
        if total_months > MAX_ATTENDANCE_BUCKETS:
            return 400, {
                "detail": f"Date range is too large ({total_months} months; maximum {MAX_ATTENDANCE_BUCKETS} buckets allowed). Switch to Years or pick a shorter range."
            }
        y, m = from_date.year, from_date.month
        same_year = from_date.year == to_date.year
        while (y, m) <= (to_date.year, to_date.month):
            first_d = timezone.datetime(y, m, 1).date()
            last_d = _month_end_date(y, m)
            bucket_specs.append({
                "start": first_d.isoformat(),
                "label": first_d.strftime("%b") if same_year else first_d.strftime("%b '%y"),
                "tooltip_label": first_d.strftime("%B %Y"),
                "d_start": max(from_date, first_d),
                "d_end": min(to_date, last_d),
            })
            m += 1
            if m > 12:
                m = 1
                y += 1

    else:  # year
        total_years = (to_date.year - from_date.year) + 1
        if total_years > MAX_ATTENDANCE_BUCKETS:
            return 400, {
                "detail": f"Date range is too large ({total_years} years; maximum {MAX_ATTENDANCE_BUCKETS} buckets allowed)."
            }
        for y in range(from_date.year, to_date.year + 1):
            first_d = timezone.datetime(y, 1, 1).date()
            last_d = timezone.datetime(y, 12, 31).date()
            bucket_specs.append({
                "start": first_d.isoformat(),
                "label": str(y),
                "tooltip_label": str(y),
                "d_start": max(from_date, first_d),
                "d_end": min(to_date, last_d),
            })

    # Query single source of truth: Attendance, MemberProfile, Enrollment
    daily_checkins: dict = {}
    active_profiles = []
    enrollment_spans: dict[int, list[tuple]] = {}

    if target_ids:
        att_rows = Attendance.objects.filter(
            member_id__in=target_ids,
            check_in_date__gte=from_date,
            check_in_date__lte=to_date,
        ).values_list("member_id", "check_in_date")
        for mid, cdate in att_rows:
            daily_checkins.setdefault(cdate, set()).add(mid)

        active_profiles = list(
            MemberProfile.objects.filter(id__in=target_ids).only(
                "id", "membership_status", "date_joined", "expiry_date"
            )
        )
        for enr in Enrollment.objects.filter(
            member_id__in=target_ids,
            end_date__gte=from_date,
            start_date__lte=to_date,
        ).values_list("member_id", "start_date", "end_date"):
            enrollment_spans.setdefault(enr[0], []).append((enr[1], enr[2]))

    def _expected_on_day(day) -> tuple[int, int]:
        checked_set = daily_checkins.get(day, set())
        c_count = len(checked_set)
        if day > today or not active_profiles:
            return c_count, c_count

        s_count = 0
        for prof in active_profiles:
            if prof.id in checked_set:
                s_count += 1
                continue
            spans = enrollment_spans.get(prof.id, [])
            in_enrollment = any(st <= day <= en for st, en in spans)
            if in_enrollment or (
                prof.is_active_on(day)
                and (prof.date_joined is None or day >= prof.date_joined)
            ):
                s_count += 1
        return c_count, max(c_count, s_count)

    buckets = []
    for spec in bucket_specs:
        c_sum = 0
        s_sum = 0
        cur = spec["d_start"]
        while cur <= spec["d_end"]:
            c_day, s_day = _expected_on_day(cur)
            c_sum += c_day
            s_sum += s_day
            cur += one_day
        metrics = compute_attendance_bucket_metrics(c_sum, s_sum)
        buckets.append({
            "start": spec["start"],
            "key": spec["start"],
            "label": spec["label"],
            "tooltip_label": spec["tooltip_label"],
            **metrics,
        })

    total_checked_in = sum(b["checked_in"] for b in buckets)
    total_scheduled = sum(b["scheduled"] for b in buckets)
    summary_metrics = compute_attendance_bucket_metrics(total_checked_in, total_scheduled)

    return 200, {
        "granularity": granularity,
        "period": PERIOD_LABELS[granularity],
        "from": from_date.isoformat(),
        "to": to_date.isoformat(),
        "member_id": member_filter,
        "assigned_members": assigned_members if assigned_members is not None else [],
        "updated_at": timezone.now().isoformat(),
        "buckets": buckets,
        "summary": summary_metrics,
    }


_SPEC_LOOKUP = {s.lower(): s for s in STANDARD_SPECIALIZATIONS}
_SPEC_LOOKUP.update({
    "functional training": "Functional",
    "functional fitness": "Functional",
    "cross-training": "CrossFit",
    "hiirox": "Hyrox",
})
_DAY_LOOKUP = {
    "mon": "Mon", "monday": "Mon",
    "tue": "Tue", "tuesday": "Tue",
    "wed": "Wed", "wednesday": "Wed",
    "thu": "Thu", "thursday": "Thu",
    "fri": "Fri", "friday": "Fri",
    "sat": "Sat", "saturday": "Sat",
    "sun": "Sun", "sunday": "Sun",
}
_JS_DOW_TO_ABBR = ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")
_HHMM_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


def _to_mins(hhmm: str) -> int:
    h, m = hhmm.split(":", 1)
    return int(h) * 60 + int(m)


def _fmt_12h(hhmm: str) -> str:
    h, m = map(int, hhmm.split(":", 1))
    ampm = "AM" if h < 12 else "PM"
    h12 = h % 12 or 12
    return f"{h12}:{m:02d} {ampm}"


def normalize_specializations(raw, *, allow_empty=True):
    """Normalize standardized trainer specializations and reject non-standard names."""
    if raw is None:
        items = []
    elif isinstance(raw, (list, tuple)):
        items = [str(x or "").strip() for x in raw if str(x or "").strip()]
    else:
        items = [c.strip() for c in re.split(r"[,]+", str(raw or "")) if c.strip()]

    out = []
    invalid = []
    for item in items:
        canon = _SPEC_LOOKUP.get(item.lower())
        if canon is None:
            invalid.append(item)
        elif canon not in out:
            out.append(canon)
    if invalid:
        raise ValidationError(
            f"Choose standardized specializations only. Invalid: {', '.join(invalid)}."
        )
    if not out and not allow_empty:
        raise ValidationError("Select at least one specialization.")
    return out


def trainer_specializations_list(profile) -> list[str]:
    """Return canonical list of specializations for a TrainerProfile (safe pre-migration)."""
    if has_trainer_config_columns():
        raw_list = getattr(profile, "specializations", None) or []
        if isinstance(raw_list, list) and raw_list:
            out = []
            for x in raw_list:
                s = str(x or "").strip()
                if s and s not in out:
                    out.append(s)
            if out:
                return out
    raw_str = (getattr(profile, "specialization", "") or "").strip()
    if not raw_str:
        return []
    out = []
    for chunk in re.split(r"[,&/]+", raw_str):
        t = chunk.strip()
        if not t:
            continue
        canon = _SPEC_LOOKUP.get(t.lower(), t)
        if canon not in out:
            out.append(canon)
    return out


def normalize_available_days(raw):
    """Validate and sort available days in Mon–Sun order."""
    if raw is None:
        return []
    if isinstance(raw, str):
        items = [x.strip() for x in raw.split(",") if x.strip()]
    elif isinstance(raw, (list, tuple)):
        items = [str(x or "").strip() for x in raw if str(x or "").strip()]
    else:
        raise ValidationError("Invalid available_days format.")
    picked = set()
    for item in items:
        abbr = _DAY_LOOKUP.get(item.lower())
        if abbr is None:
            raise ValidationError(f"Unknown day '{item}'. Use Mon through Sun.")
        picked.add(abbr)
    return [d for d in DAY_ABBRS if d in picked]


def validate_availability_hours(start_str: str, end_str: str):
    """Validate available start/end HH:MM window when either side is supplied."""
    s = (start_str or "").strip()
    e = (end_str or "").strip()
    if not s and not e:
        return "", ""
    if not _HHMM_RE.match(s) or not _HHMM_RE.match(e):
        raise ValidationError("Available hours must use 24-hour HH:MM format (e.g. 06:00 and 22:00).")
    if _to_mins(s) >= _to_mins(e):
        raise ValidationError("Availability end time must be after start time.")
    return s, e


_WEEKDAY_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def compact_day_ranges(days: list[str]) -> str:
    """Compress consecutive weekday names into ranges (e.g. Mon, Tue, Wed -> Mon–Wed)."""
    order = {d: i for i, d in enumerate(_WEEKDAY_ORDER)}
    ordered = sorted({d for d in (days or []) if d in order}, key=lambda d: order[d])
    if not ordered:
        return ", ".join(days or [])
    ranges = []
    start = prev = ordered[0]
    for d in ordered[1:]:
        if order[d] == order[prev] + 1:
            prev = d
        else:
            ranges.append(start if start == prev else f"{start}–{prev}")
            start = prev = d
    ranges.append(start if start == prev else f"{start}–{prev}")
    return ", ".join(ranges)


def format_availability_label(days: list[str], start_str: str, end_str: str) -> str:
    """Build a concise human-readable summary string from structured availability."""
    parts = []
    if days:
        parts.append(compact_day_ranges(days))
    if start_str and end_str and _HHMM_RE.match(start_str) and _HHMM_RE.match(end_str):
        parts.append(f"{_fmt_12h(start_str)} - {_fmt_12h(end_str)}")
    return " · ".join(parts)[:160]


def validate_session_against_trainer(trainer, fields: dict, *, existing=None):
    """Enforce session type, capacity, availability window, and non-overlapping trainer schedules."""
    session_type = fields.get(
        "session_type",
        getattr(existing, "session_type", TrainerSession.SessionType.GROUP)
        if existing and has_session_type_columns()
        else TrainerSession.SessionType.GROUP,
    )
    if session_type not in (TrainerSession.SessionType.ONE_ON_ONE, TrainerSession.SessionType.GROUP):
        raise ValidationError("Session type must be One-on-One or Group Training.")

    if has_trainer_config_columns():
        offers_1on1 = bool(getattr(trainer, "offers_one_on_one", True))
        offers_group = bool(getattr(trainer, "offers_group", True))
        trainer_sess_cap = int(getattr(trainer, "session_capacity", 20) or 20)
        avail_days = list(getattr(trainer, "available_days", None) or [])
        avail_start = str(getattr(trainer, "available_start", "") or "").strip()
        avail_end = str(getattr(trainer, "available_end", "") or "").strip()
    else:
        offers_1on1 = True
        offers_group = True
        trainer_sess_cap = 100
        avail_days = []
        avail_start = ""
        avail_end = ""

    if session_type == TrainerSession.SessionType.ONE_ON_ONE:
        if not offers_1on1:
            raise ValidationError("This trainer is not configured for One-on-One sessions.")
        fields["capacity"] = 1
    else:
        if not offers_group:
            raise ValidationError("This trainer is not configured for Group Training sessions.")
        cap = fields.get("capacity", getattr(existing, "capacity", trainer_sess_cap))
        if int(cap) > trainer_sess_cap:
            raise ValidationError(
                f"Group session capacity ({cap}) cannot exceed this trainer's limit ({trainer_sess_cap})."
            )

    dow = fields.get("day_of_week", getattr(existing, "day_of_week", None))
    s_date = fields.get(
        "session_date",
        getattr(existing, "session_date", None) if existing and has_trainer_session_date_column() else None,
    )
    start_time = fields.get("start_time", getattr(existing, "start_time", "07:00"))
    duration_mins = int(fields.get("duration_mins", getattr(existing, "duration_mins", 45)))
    start_m = _to_mins(start_time)
    end_m = start_m + duration_mins

    # Availability day & hour checks (when configured by Owner)
    if avail_days and dow is not None and 0 <= int(dow) <= 6:
        day_abbr = _JS_DOW_TO_ABBR[int(dow)]
        if day_abbr not in avail_days:
            raise ValidationError(
                f"This trainer is not available on {day_abbr}. Available days: {', '.join(avail_days)}."
            )
    if avail_start and avail_end and _HHMM_RE.match(avail_start) and _HHMM_RE.match(avail_end):
        a_start = _to_mins(avail_start)
        a_end = _to_mins(avail_end)
        if start_m < a_start or end_m > a_end:
            raise ValidationError(
                f"Session time must fall within trainer hours ({_fmt_12h(avail_start)} – {_fmt_12h(avail_end)})."
            )

    # Prevent overlapping schedules for the same trainer
    status_val = fields.get(
        "status",
        getattr(existing, "status", TrainerSession.Status.SCHEDULED)
        if existing and has_session_type_columns()
        else TrainerSession.Status.SCHEDULED,
    )
    if status_val == TrainerSession.Status.CANCELLED:
        return fields

    qs = defer_missing_trainer_fields(
        TrainerSession.objects.filter(trainer=trainer, is_active=True)
    )
    if existing is not None:
        qs = qs.exclude(pk=existing.pk)
    if has_session_type_columns():
        qs = qs.exclude(status=TrainerSession.Status.CANCELLED)

    for other in qs:
        other_date = getattr(other, "session_date", None) if has_trainer_session_date_column() else None
        if s_date is not None and other_date is not None:
            same_day = s_date == other_date
        else:
            same_day = int(other.day_of_week) == int(dow)
        if not same_day:
            continue
        o_start = _to_mins(other.start_time)
        o_end = o_start + int(other.duration_mins)
        if start_m < o_end and o_start < end_m:
            raise ValidationError(
                f"Schedule overlap: trainer already has '{other.name}' "
                f"({_fmt_12h(other.start_time)} – {_fmt_12h(f'{o_end // 60:02d}:{o_end % 60:02d}')}) on that day."
            )
    return fields


def book_member_session(session: TrainerSession, member, booking_date: _date):
    """Book a member into a TrainerSession on ``booking_date``, enforcing capacity & no overlap."""
    if not has_session_booking_table():
        raise ValidationError("Run python manage.py migrate to enable session bookings.")
    if not isinstance(booking_date, _date):
        raise ValidationError("A valid booking date is required.")

    js_dow = (booking_date.weekday() + 1) % 7
    with transaction.atomic():
        locked = defer_missing_trainer_fields(
            TrainerSession.objects.select_for_update().filter(pk=session.pk, is_active=True)
        ).first()
        if locked is None:
            raise ValidationError("This session is no longer available.")
        if has_session_type_columns() and locked.status == TrainerSession.Status.CANCELLED:
            raise ValidationError("This session has been cancelled.")

        s_date = getattr(locked, "session_date", None) if has_trainer_session_date_column() else None
        if s_date is not None and s_date != booking_date:
            raise ValidationError("This class is only scheduled for its specific date.")
        if s_date is None and int(locked.day_of_week) != js_dow:
            raise ValidationError("This class is not scheduled on the selected day of the week.")

        if SessionBooking.objects.filter(
            session=locked,
            member=member,
            booking_date=booking_date,
            status=SessionBooking.Status.BOOKED,
        ).exists():
            raise ValidationError("You have already booked this session.")

        # Prevent overlapping bookings for the same member on the same date
        n_start = _to_mins(locked.start_time)
        n_end = n_start + int(locked.duration_mins)
        other_bookings = SessionBooking.objects.filter(
            member=member,
            booking_date=booking_date,
            status=SessionBooking.Status.BOOKED,
        ).select_related("session")
        for b in other_bookings:
            o_start = _to_mins(b.session.start_time)
            o_end = o_start + int(b.session.duration_mins)
            if n_start < o_end and o_start < n_end:
                raise ValidationError(
                    f"You already have '{b.session.name}' booked at an overlapping time on {booking_date.isoformat()}."
                )

        # Enforce capacity (One-on-One is always 1; Group Training uses session.capacity)
        is_1on1 = (
            has_session_type_columns()
            and locked.session_type == TrainerSession.SessionType.ONE_ON_ONE
        )
        max_cap = 1 if is_1on1 else int(locked.capacity)
        booked_count = SessionBooking.objects.filter(
            session=locked,
            booking_date=booking_date,
            status=SessionBooking.Status.BOOKED,
        ).count()
        if booked_count >= max_cap:
            if is_1on1 or max_cap == 1:
                raise ValidationError("This One-on-One session is already booked by another member.")
            raise ValidationError("This group training session is already full.")

        return SessionBooking.objects.create(
            session=locked,
            member=member,
            booking_date=booking_date,
            status=SessionBooking.Status.BOOKED,
        )


def cancel_member_session_booking(session: TrainerSession, member, booking_date: _date) -> bool:
    """Cancel a member's active booking for ``session`` on ``booking_date``."""
    if not has_session_booking_table():
        return False
    updated = SessionBooking.objects.filter(
        session=session,
        member=member,
        booking_date=booking_date,
        status=SessionBooking.Status.BOOKED,
    ).update(status=SessionBooking.Status.CANCELLED)
    return updated > 0


