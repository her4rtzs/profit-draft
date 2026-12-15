"""Trainer endpoints: the owner manages trainers and assignments; members pick or request one."""

from datetime import date
import re
import secrets
import string

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.validators import validate_email
from django.db import connection, transaction
from django.db.models import Q
from django.urls import reverse
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.emails import send_invite_email
from apps.accounts.models import Role, StaffInvite
from apps.accounts.services import create_staff_invite, normalize_email
from apps.announcements.models import Announcement
from apps.membership.models import Attendance, MemberProfile
from apps.membership.services import check_in_member, validate_full_name
from apps.notifications.models import Notification
from apps.notifications.services import (
    clear_notifications,
    delete_notification,
    mark_all_read,
    mark_read,
    notify,
    notify_many,
    unread_count,
)
from .notifications import build_notification_payload
from .permissions import MemberAccess
from apps.trainers import services
from apps.trainers.models import (
    DAY_ABBRS,
    STANDARD_SPECIALIZATIONS,
    SessionBooking,
    Specialization,
    TrainerAssignment,
    TrainerFeedback,
    TrainerProfile,
    TrainerRequest,
    TrainerSession,
)


class IsOwner(BasePermission):
    def has_permission(self, request, view):
        user = getattr(request, "user", None)
        return bool(
            user
            and user.is_authenticated
            and getattr(user, "is_active", False)
            and getattr(user, "role", "") == "OWNER"
        )


class IsMember(BasePermission):
    def has_permission(self, request, view):
        user = getattr(request, "user", None)
        return bool(
            user
            and user.is_authenticated
            and getattr(user, "is_active", False)
            and getattr(user, "role", "") == "MEMBER"
        )


def _effective_trainer_user(request):
    """Return the authenticated request user (never impersonates an anonymous caller)."""
    return getattr(request, "user", None)


class IsTrainerOrOwner(BasePermission):
    """Permits access to active users with role TRAINER or OWNER."""

    def has_permission(self, request, view):
        user = _effective_trainer_user(request)
        return bool(
            user
            and getattr(user, "is_authenticated", False)
            and getattr(user, "is_active", False)
            and getattr(user, "role", "") in ("TRAINER", "OWNER")
        )


def _name(user):
    return user.get_full_name() or user.username


def _fail(exc):
    raise ValidationError({"detail": " ".join(exc.messages)})


def _invite_status_for(user):
    if user.is_active:
        return "ACTIVE"
    now = timezone.now()
    latest = StaffInvite.objects.filter(email=normalize_email(user.email), role=Role.TRAINER).order_by("-created_at", "-id").first()
    if latest and latest.used_at is None and latest.revoked_at is None:
        if latest.is_usable(now):
            return "INVITE_PENDING"
        if latest.is_expired(now):
            return "INVITE_EXPIRED"
    return "DEACTIVATED"


def _has_phone_column():
    return services.has_trainer_phone_column()


def _has_status_column():
    return services.has_trainer_status_column()


def _has_session_table():
    return services.has_trainer_session_table()


def _trainer_qs():
    return services.defer_missing_trainer_fields(TrainerProfile.objects.select_related("user"))


def _trainer_status_value(t):
    if _has_status_column():
        raw = str(getattr(t, "status", "") or "").strip().lower()
        if raw in (TrainerProfile.Status.ACTIVE, TrainerProfile.Status.ON_LEAVE, TrainerProfile.Status.INACTIVE):
            if raw == TrainerProfile.Status.ACTIVE and not t.is_active:
                return TrainerProfile.Status.INACTIVE
            return raw
    return TrainerProfile.Status.ACTIVE if t.is_active else TrainerProfile.Status.INACTIVE


def _trainer_rating_summary(t):
    try:
        fb_qs = TrainerFeedback.objects.filter(
            trainer=t, direction=TrainerFeedback.Direction.MEMBER_TO_TRAINER
        ).order_by("-created_at")
        seen_members = set()
        fb_list = []
        for f in fb_qs[:100]:
            if f.member_id in seen_members:
                continue
            seen_members.add(f.member_id)
            fb_list.append(f)
        ratings = [f.rating for f in fb_list if f.rating is not None]
        rating_count = len(ratings)
        rating_avg = round(sum(ratings) / rating_count, 1) if rating_count else None
        recent_reviews = [
            {
                "rating": f.rating,
                "comment": (f.comment or "")[:200],
                "created_at": f.created_at.isoformat() if f.created_at else "",
            }
            for f in fb_list[:5]
            if (f.comment or "").strip() or f.rating is not None
        ]
    except Exception:
        rating_avg = None
        rating_count = 0
        recent_reviews = []
    return rating_avg, rating_count, recent_reviews


def _trainer_json(t):
    load = services.load(t)
    status_val = _trainer_status_value(t)
    specs = services.trainer_specializations_list(t)
    has_cfg = services.has_trainer_config_columns()
    avail_days = list(getattr(t, "available_days", None) or []) if has_cfg else []
    avail_start = str(getattr(t, "available_start", "") or "") if has_cfg else ""
    avail_end = str(getattr(t, "available_end", "") or "") if has_cfg else ""
    avail_label = (
        services.format_availability_label(avail_days, avail_start, avail_end)
        if avail_days
        else (t.availability or "")
    )
    try:
        offered_qs = list(t.offered_services.filter(is_active=True))
        offered_ids = [s.pk for s in offered_qs]
        offered_list = [
            {
                "id": s.pk,
                "name": s.name,
                "price": s.price_centavos // 100,
                "student_price": (s.student_price_centavos // 100) if s.student_price_centavos else None,
            }
            for s in offered_qs
        ]
    except Exception:
        offered_ids = []
        offered_list = []
    rating_avg, rating_count, recent_reviews = _trainer_rating_summary(t)
    return {
        "id": t.pk,
        "name": _name(t.user),
        "email": t.user.email,
        "phone": t.phone if _has_phone_column() else "",
        "photo": getattr(t.user, "avatar_data", "") or "",
        "specialization": ", ".join(specs)[:120] if specs else (t.specialization or ""),
        "specializations": specs,
        "bio": t.bio,
        "availability": avail_label,
        "available_days": avail_days,
        "available_start": avail_start,
        "available_end": avail_end,
        "offers_one_on_one": bool(getattr(t, "offers_one_on_one", True)) if has_cfg else True,
        "offers_group": bool(getattr(t, "offers_group", True)) if has_cfg else True,
        "max_members": t.max_members,
        "session_capacity": int(getattr(t, "session_capacity", 20) or 20) if has_cfg else 20,
        "offered_service_ids": offered_ids,
        "offered_services": offered_list,
        "rating_avg": rating_avg,
        "rating_count": rating_count,
        "recent_reviews": recent_reviews,
        "load": load,
        "is_full": load >= t.max_members,
        "is_active": t.is_active,
        "account_active": bool(t.user.is_active),
        "status": status_val,
        "on_leave": status_val == TrainerProfile.Status.ON_LEAVE,
        "invite_status": _invite_status_for(t.user),
    }


def _request_json(r):
    return {
        "id": r.pk,
        "status": r.status,
        "note": r.note,
        "member_id": r.member_id,
        "member_name": _name(r.member.user),
        "trainer_id": r.trainer_id,
        "trainer_name": _name(r.trainer.user) if r.trainer_id else None,
        "created_at": r.created_at,
    }


# ----- owner -------------------------------------------------------------------------

def _generate_temp_password():
    alphabet = string.ascii_letters + string.digits + "!@#$%"
    core = [
        secrets.choice(string.ascii_uppercase),
        secrets.choice(string.ascii_lowercase),
        secrets.choice(string.digits),
        secrets.choice("!@#$%"),
    ] + [secrets.choice(alphabet) for _ in range(8)]
    secrets.SystemRandom().shuffle(core)
    return "".join(core)


def _split_full_name(full_name):
    parts = [p for p in str(full_name or "").strip().split() if p]
    if not parts:
        return "", ""
    return parts[0][:150], " ".join(parts[1:])[:150]


def _try_send_invite(request, invite, raw_token):
    accept_url = request.build_absolute_uri(
        reverse("accounts:accept_invite", kwargs={"invite_id": invite.pk, "token": raw_token})
    )
    backend = getattr(settings, "EMAIL_BACKEND", "")
    is_non_delivery = any(b in backend for b in ("console.", "locmem.", "dummy."))
    if is_non_delivery:
        return accept_url, False, "Email delivery is not configured on this server. Copy and share the invitation link below."
    try:
        send_invite_email(invite, raw_token, accept_url)
        return accept_url, True, "Invitation email sent to the trainer."
    except Exception:
        return accept_url, False, "Email delivery failed. Copy and share the invitation link below."


class StaffTrainerListView(APIView):
    """GET trainers with their workload. POST creates a trainer profile (and account if requested)."""

    permission_classes = [IsOwner]

    def get(self, request):
        rows = _trainer_qs()
        return Response([_trainer_json(t) for t in rows])

    def post(self, request):
        if not (_has_phone_column() and _has_status_column()):
            return Response(
                {"detail": "Database migration pending. Please run python manage.py migrate first."},
                status=503,
            )
        User = get_user_model()
        user_id = request.data.get("user_id")
        if user_id:
            user = User.objects.filter(pk=user_id, role="TRAINER").first()
            if user is None:
                return Response({"detail": "Pick a user whose role is Trainer."}, status=400)
            if _trainer_qs().filter(user=user).exists():
                return Response({"detail": "This trainer already has a profile."}, status=400)
            profile = TrainerProfile.objects.create(user=user, **_profile_fields(request.data, creating=True))
            return Response(_trainer_json(profile), status=201)

        full_name = str(request.data.get("full_name") or "").strip()
        raw_email = str(request.data.get("email") or "").strip()
        access_mode = str(request.data.get("access_mode") or "invite").strip()
        if not full_name:
            return Response({"detail": "Full name is required."}, status=400)
        if not raw_email:
            return Response({"detail": "Email address is required."}, status=400)
        try:
            validate_email(raw_email)
        except DjangoValidationError:
            return Response({"detail": "Enter a valid email address."}, status=400)
        if access_mode not in ("invite", "temp_password"):
            return Response({"detail": "Invalid account access mode."}, status=400)

        email = normalize_email(raw_email)
        if User.objects.filter(Q(username__iexact=email) | Q(email__iexact=email)).exists():
            return Response({"detail": "An account with this email address already exists."}, status=400)

        fields = _profile_fields(request.data, creating=True)
        first_name, last_name = _split_full_name(full_name)

        if access_mode == "temp_password":
            temp_password = str(request.data.get("temp_password") or "").strip() or _generate_temp_password()
            with transaction.atomic():
                user = User(
                    username=email,
                    email=email,
                    first_name=first_name,
                    last_name=last_name,
                    role=Role.TRAINER,
                    is_active=True,
                    must_change_password=True,
                )
                try:
                    validate_password(temp_password, user)
                except DjangoValidationError as exc:
                    return Response({"detail": " ".join(exc.messages)}, status=400)
                user.set_password(temp_password)
                user.save()
                profile = TrainerProfile.objects.create(user=user, **fields)
            payload = _trainer_json(profile)
            payload.update({
                "access_mode": "temp_password",
                "temp_password": temp_password,
                "must_change_password": True,
            })
            return Response(payload, status=201)

        with transaction.atomic():
            user = User(
                username=email,
                email=email,
                first_name=first_name,
                last_name=last_name,
                role=Role.TRAINER,
                is_active=False,
            )
            user.set_unusable_password()
            user.save()
            profile = TrainerProfile.objects.create(user=user, **fields)
            invite, raw_token = create_staff_invite(owner=request.user, email=email, role=Role.TRAINER)

        accept_url, email_sent, email_note = _try_send_invite(request, invite, raw_token)
        payload = _trainer_json(profile)
        payload.update({
            "access_mode": "invite",
            "invite_url": accept_url,
            "invite_expires_hours": 72,
            "email_sent": email_sent,
            "email_status_note": email_note,
        })
        return Response(payload, status=201)


class StaffTrainerCandidatesView(APIView):
    """GET trainer logins that do not have a profile yet."""

    permission_classes = [IsOwner]

    def get(self, request):
        User = get_user_model()
        rows = User.objects.filter(role="TRAINER", trainer_profile__isnull=True).order_by("username")
        return Response([{"id": u.pk, "name": _name(u), "email": u.email} for u in rows])


class StaffTrainerOptionsView(APIView):
    """GET standardized specializations and availability days for Owner trainer setup."""

    permission_classes = [IsOwner]

    def get(self, request):
        return Response({
            "specializations": active_specializations_list(),
            "days": list(DAY_ABBRS),
        })


class StaffTrainerDetailView(APIView):
    permission_classes = [IsOwner]

    def patch(self, request, pk):
        profile = _trainer_qs().filter(pk=pk).first()
        if profile is None:
            return Response({"detail": "Trainer not found."}, status=404)
        data = request.data if isinstance(request.data, dict) else {}
        fields = _profile_fields(data, creating=False, existing=profile)
        with transaction.atomic():
            if "account_active" in data:
                next_acc = bool(data.get("account_active"))
                if profile.user.is_active != next_acc:
                    profile.user.is_active = next_acc
                    profile.user.save(update_fields=["is_active"])
                if not next_acc:
                    if profile.user.email:
                        StaffInvite.objects.filter(
                            email__iexact=profile.user.email,
                            role=Role.TRAINER,
                            used_at__isnull=True,
                            revoked_at__isnull=True,
                        ).update(revoked_at=timezone.now())
                    fields["is_active"] = False
                    if _has_status_column():
                        fields["status"] = TrainerProfile.Status.INACTIVE
                elif "status" not in data and "is_active" not in data:
                    fields["is_active"] = True
                    if _has_status_column():
                        fields["status"] = TrainerProfile.Status.ACTIVE
            for key, value in fields.items():
                setattr(profile, key, value)
            if fields:
                profile.save(update_fields=list(fields.keys()))
            if "offered_service_ids" in data and isinstance(data.get("offered_service_ids"), list):
                try:
                    from apps.finance.models import ServiceRate

                    ids = [int(x) for x in data.get("offered_service_ids") if str(x).isdigit()]
                    profile.offered_services.set(ServiceRate.objects.filter(pk__in=ids, is_active=True))
                except Exception:
                    pass
        return Response(_trainer_json(profile))


class StaffTrainerResendInviteView(APIView):
    """Issue a fresh 72-hour invite link for a trainer whose account is still pending."""

    permission_classes = [IsOwner]

    def post(self, request, pk):
        profile = _trainer_qs().filter(pk=pk).first()
        if profile is None:
            return Response({"detail": "Trainer not found."}, status=404)
        if profile.user.is_active:
            return Response({"detail": "This trainer account is already active."}, status=400)
        now = timezone.now()
        email = normalize_email(profile.user.email)
        StaffInvite.objects.filter(
            email=email,
            role=Role.TRAINER,
            used_at__isnull=True,
            revoked_at__isnull=True,
        ).update(revoked_at=now)
        invite, raw_token = create_staff_invite(owner=request.user, email=email, role=Role.TRAINER)
        accept_url, email_sent, email_note = _try_send_invite(request, invite, raw_token)
        return Response({
            "detail": email_note,
            "invite_url": accept_url,
            "invite_expires_hours": 72,
            "email_sent": email_sent,
            "email_status_note": email_note,
            "trainer": _trainer_json(profile),
        })


def _profile_fields(data, *, creating, existing=None):
    fields = {}
    has_cfg = services.has_trainer_config_columns()
    for key in (("bio", "availability", "phone") if _has_phone_column() else ("bio", "availability")):
        if key in data:
            max_len = 500 if key == "bio" else (40 if key == "phone" else 160)
            fields[key] = str(data.get(key) or "")[:max_len]

    if "specializations" in data or "specialization" in data:
        raw_specs = data.get("specializations") if "specializations" in data else data.get("specialization")
        try:
            specs = services.normalize_specializations(raw_specs, allow_empty=True)
        except DjangoValidationError as exc:
            _fail(exc)
        fields["specialization"] = ", ".join(specs)[:120]
        if has_cfg:
            fields["specializations"] = specs

    if has_cfg:
        days_changed = "available_days" in data
        hours_changed = "available_start" in data or "available_end" in data
        cur_days = list(getattr(existing, "available_days", None) or []) if existing else []
        cur_start = str(getattr(existing, "available_start", "") or "") if existing else ""
        cur_end = str(getattr(existing, "available_end", "") or "") if existing else ""
        if days_changed:
            try:
                cur_days = services.normalize_available_days(data.get("available_days"))
            except DjangoValidationError as exc:
                _fail(exc)
            fields["available_days"] = cur_days
        if hours_changed:
            s_raw = data.get("available_start", cur_start)
            e_raw = data.get("available_end", cur_end)
            try:
                cur_start, cur_end = services.validate_availability_hours(str(s_raw or ""), str(e_raw or ""))
            except DjangoValidationError as exc:
                _fail(exc)
            fields["available_start"] = cur_start
            fields["available_end"] = cur_end
        if (days_changed or hours_changed) and "availability" not in data:
            formatted = services.format_availability_label(cur_days, cur_start, cur_end)
            if formatted:
                fields["availability"] = formatted

        has_1on1 = "offers_one_on_one" in data
        has_group = "offers_group" in data
        if has_1on1 or has_group:
            v_1on1 = bool(data.get("offers_one_on_one")) if has_1on1 else bool(getattr(existing, "offers_one_on_one", True) if existing else True)
            v_group = bool(data.get("offers_group")) if has_group else bool(getattr(existing, "offers_group", True) if existing else True)
            if not v_1on1 and not v_group:
                raise ValidationError({"detail": "Select at least one training session type (One-on-One or Group Training)."})
            fields["offers_one_on_one"] = v_1on1
            fields["offers_group"] = v_group

        if "session_capacity" in data:
            try:
                sess_cap = int(data.get("session_capacity"))
            except (TypeError, ValueError):
                sess_cap = -1
            if sess_cap < 1 or sess_cap > 100:
                raise ValidationError({"detail": "Session capacity must be between 1 and 100 participants."})
            fields["session_capacity"] = sess_cap

    if "max_members" in data:
        try:
            cap = int(data.get("max_members"))
        except (TypeError, ValueError):
            cap = -1
        if cap < 1 or cap > 200:
            raise ValidationError({"detail": "Maximum roster members must be between 1 and 200."})
        fields["max_members"] = cap
    valid_statuses = (
        TrainerProfile.Status.ACTIVE,
        TrainerProfile.Status.ON_LEAVE,
        TrainerProfile.Status.INACTIVE,
    )
    if "status" in data:
        raw_status = str(data.get("status") or "").strip().lower()
        if raw_status not in valid_statuses:
            raise ValidationError({"detail": "Status must be active, on_leave, or inactive."})
        if raw_status == TrainerProfile.Status.ON_LEAVE and not _has_status_column():
            raise ValidationError({"detail": "Run python manage.py migrate to enable On Leave status."})
        fields["is_active"] = raw_status == TrainerProfile.Status.ACTIVE
        if _has_status_column():
            fields["status"] = raw_status
    elif "is_active" in data:
        active = bool(data.get("is_active"))
        fields["is_active"] = active
        if _has_status_column():
            fields["status"] = TrainerProfile.Status.ACTIVE if active else TrainerProfile.Status.INACTIVE
    elif creating:
        fields["is_active"] = True
        if _has_status_column():
            fields["status"] = TrainerProfile.Status.ACTIVE
    return fields


class StaffMemberTrainerView(APIView):
    """POST {"trainer_id": n} assigns or changes a member's trainer. Confirmation is on the page."""

    permission_classes = [IsOwner]

    def post(self, request, pk):
        member = MemberProfile.objects.select_related("user").filter(pk=pk).first()
        trainer = _trainer_qs().filter(pk=request.data.get("trainer_id")).first()
        if member is None:
            return Response({"detail": "Member not found."}, status=404)
        if trainer is None:
            return Response({"detail": "Trainer not found."}, status=404)
        try:
            services.assign_trainer(member, trainer, actor=request.user)
        except DjangoValidationError as exc:
            _fail(exc)
        return Response({"detail": f"{_name(member.user)} now trains with {_name(trainer.user)}."})


class StaffMemberTrainerRemoveView(APIView):
    permission_classes = [IsOwner]

    def post(self, request, pk):
        member = MemberProfile.objects.select_related("user").filter(pk=pk).first()
        if member is None:
            return Response({"detail": "Member not found."}, status=404)
        try:
            services.remove_trainer(member, actor=request.user)
        except DjangoValidationError as exc:
            _fail(exc)
        return Response({"detail": f"{_name(member.user)} no longer has a trainer."})


class StaffTrainerRequestListView(APIView):
    permission_classes = [IsOwner]

    def get(self, request):
        rows = services.defer_missing_trainer_fields(
            TrainerRequest.objects.select_related("member__user", "trainer__user"),
            prefix="trainer__",
        )
        status = request.query_params.get("status", "PENDING")
        if status:
            rows = rows.filter(status=status)
        return Response([_request_json(r) for r in rows[:100]])


class StaffTrainerRequestDecideView(APIView):
    """POST {"approve": true, "trainer_id": n?} or {"approve": false}."""

    permission_classes = [IsOwner]

    def post(self, request, pk):
        req = (
            services.defer_missing_trainer_fields(
                TrainerRequest.objects.select_related("member__user", "trainer__user"),
                prefix="trainer__",
            )
            .filter(pk=pk)
            .first()
        )
        if req is None:
            return Response({"detail": "Request not found."}, status=404)
        trainer = None
        if request.data.get("trainer_id"):
            trainer = _trainer_qs().filter(pk=request.data.get("trainer_id")).first()
            if trainer is None:
                return Response({"detail": "Trainer not found."}, status=404)
        try:
            services.decide_request(req, approve=bool(request.data.get("approve")), actor=request.user, trainer=trainer)
        except DjangoValidationError as exc:
            _fail(exc)
        req.refresh_from_db()
        return Response(_request_json(req))


# ----- member -------------------------------------------------------------------------

def _member_profile(user):
    return MemberProfile.objects.filter(user=user).first()


class MemberTrainerView(APIView):
    """GET my current trainer, my pending request, and the trainers I can pick from."""

    permission_classes = [IsMember, MemberAccess]

    def get(self, request):
        profile = _member_profile(request.user)
        if profile is None:
            return Response({"detail": "No membership profile found."}, status=404)
        current = services.current_assignment(profile)
        pending = TrainerRequest.objects.filter(member=profile, status=TrainerRequest.Status.PENDING).first()
        options = [
            _trainer_json(t)
            for t in _trainer_qs().filter(is_active=True)
            if services.is_trainer_assignable(t)
        ]
        sessions = []
        bookings = []
        if current and _has_session_table():
            session_rows = list(
                services.defer_missing_trainer_fields(
                    TrainerSession.objects.filter(trainer=current.trainer, is_active=True)
                    .select_related("trainer__user")
                    .order_by("day_of_week", "start_time", "id"),
                    prefix="trainer__",
                )
            )
            sessions = [_session_json(s) for s in session_rows]
        if services.has_session_booking_table():
            today = timezone.localdate()
            active_b = (
                SessionBooking.objects.filter(
                    status=SessionBooking.Status.BOOKED,
                    booking_date__gte=today,
                    session__is_active=True,
                )
                .select_related("session")
                .order_by("booking_date", "id")
            )
            counts_by_slot = {}
            my_slots = set()
            for b in active_b:
                slot_key = (b.session_id, b.booking_date.isoformat())
                counts_by_slot[slot_key] = counts_by_slot.get(slot_key, 0) + 1
                if b.member_id == profile.pk:
                    my_slots.add(slot_key)
                    bookings.append({
                        "session_id": b.session_id,
                        "date": b.booking_date.isoformat(),
                        "time": b.session.start_time,
                        "name": b.session.name,
                    })
            for s_dict in sessions:
                s_date = s_dict.get("date")
                if s_date:
                    bc = counts_by_slot.get((s_dict["id"], s_date), 0)
                    s_dict["booked_count"] = bc
                    s_dict["spots_left"] = max(0, int(s_dict["cap"]) - bc)
                    s_dict["is_booked"] = (s_dict["id"], s_date) in my_slots
        return Response({
            "trainer": _trainer_json(current.trainer) if current else None,
            "pending_request": _request_json(pending) if pending else None,
            "options": options,
            "sessions": sessions,
            "bookings": bookings,
        })


class MemberTrainerRequestView(APIView):
    """POST {"trainer_id": n?, "note": "..."} asks for a trainer. The owner decides."""

    permission_classes = [IsMember, MemberAccess]

    def post(self, request):
        profile = _member_profile(request.user)
        if profile is None:
            return Response({"detail": "No membership profile found."}, status=404)
        trainer = None
        if request.data.get("trainer_id"):
            trainer = _trainer_qs().filter(pk=request.data.get("trainer_id")).first()
            if trainer is None:
                return Response({"detail": "Trainer not found."}, status=404)
        try:
            req = services.request_trainer(profile, trainer=trainer, note=str(request.data.get("note") or ""))
        except DjangoValidationError as exc:
            _fail(exc)
        return Response(_request_json(req), status=201)


class MemberTrainerRequestCancelView(APIView):
    permission_classes = [IsMember, MemberAccess]

    def post(self, request, pk):
        profile = _member_profile(request.user)
        req = TrainerRequest.objects.filter(pk=pk, member=profile).first() if profile else None
        if req is None:
            return Response({"detail": "Request not found."}, status=404)
        try:
            services.cancel_request(req)
        except DjangoValidationError as exc:
            _fail(exc)
        return Response(_request_json(req))


# ----- trainer portal views -----------------------------------------------------------

def _get_trainer_profile_for_user(user):
    if getattr(user, "role", "") == "TRAINER":
        profile = _trainer_qs().filter(user=user).first()
        if profile is not None:
            return profile
        if _has_phone_column() and _has_status_column():
            profile, _ = TrainerProfile.objects.get_or_create(
                user=user,
                defaults={
                    "specialization": "Functional Training & Conditioning",
                    "max_members": 20,
                    "is_active": True,
                },
            )
            return profile
        return None
    elif getattr(user, "role", "") == "OWNER":
        profile = _trainer_qs().filter(user=user).first()
        if not profile:
            profile = _trainer_qs().first()
        return profile
    return None


class TrainerProfileView(APIView):
    """GET/PATCH the logged-in trainer's own profile and settings."""

    permission_classes = [IsTrainerOrOwner]

    def _serialize(self, profile, user):
        load = services.load(profile)
        today = timezone.localdate()
        assignments = list(
            TrainerAssignment.objects.filter(trainer=profile, ended_at__isnull=True)
            .select_related("member")
        )
        assigned_ids = [a.member_id for a in assignments]
        active_members = sum(1 for a in assignments if a.member.is_active_on(today))
        today_checkins = (
            Attendance.objects.filter(member_id__in=assigned_ids, check_in_date=today).count()
            if assigned_ids else 0
        )
        unread_notifs = Notification.objects.filter(recipient=user, read_at__isnull=True).count()
        status_val = _trainer_status_value(profile)
        rating_avg, rating_count, recent_reviews = _trainer_rating_summary(profile)
        return {
            "id": profile.pk,
            "user_id": profile.user_id,
            "name": _name(profile.user),
            "first_name": profile.user.first_name,
            "last_name": profile.user.last_name,
            "email": profile.user.email,
            "username": profile.user.username,
            "photo": getattr(profile.user, "avatar_data", "") or "",
            "phone": (profile.phone if _has_phone_column() else "") or "",
            "specialization": profile.specialization,
            "specializations": services.trainer_specializations_list(profile),
            "offered_services": [
                {
                    "id": s.pk,
                    "name": s.name,
                    "price": s.price_centavos // 100,
                    "student_price": (s.student_price_centavos // 100) if s.student_price_centavos else None,
                }
                for s in (profile.offered_services.filter(is_active=True) if hasattr(profile, "offered_services") else [])
            ],
            "bio": profile.bio,
            "availability": profile.availability,
            "available_days": list(getattr(profile, "available_days", None) or []) if services.has_trainer_config_columns() else [],
            "available_start": str(getattr(profile, "available_start", "") or "") if services.has_trainer_config_columns() else "",
            "available_end": str(getattr(profile, "available_end", "") or "") if services.has_trainer_config_columns() else "",
            "offers_one_on_one": bool(getattr(profile, "offers_one_on_one", True)) if services.has_trainer_config_columns() else True,
            "offers_group": bool(getattr(profile, "offers_group", True)) if services.has_trainer_config_columns() else True,
            "max_members": profile.max_members,
            "session_capacity": int(getattr(profile, "session_capacity", 20) or 20) if services.has_trainer_config_columns() else 20,
            "load": load,
            "active_members": active_members,
            "today_checkins": today_checkins,
            "unread_notifications": unread_notifs,
            "is_full": load >= profile.max_members,
            "is_active": profile.is_active,
            "rating_avg": rating_avg,
            "rating_count": rating_count,
            "recent_reviews": recent_reviews,
            "status": status_val,
            "on_leave": status_val == TrainerProfile.Status.ON_LEAVE,
            "created_at": profile.created_at,
        }

    def get(self, request):
        user = _effective_trainer_user(request)
        profile = _get_trainer_profile_for_user(user)
        if profile is None:
            return Response({"detail": "Trainer profile not found."}, status=404)
        return Response(self._serialize(profile, user))

    def patch(self, request):
        user = _effective_trainer_user(request)
        profile = _get_trainer_profile_for_user(user)
        if profile is None:
            return Response({"detail": "Trainer profile not found."}, status=404)
        data = request.data
        update_fields = []
        raw_name = data.get("full_name") if "full_name" in data else data.get("name")
        if raw_name is not None:
            try:
                first_name, last_name = validate_full_name(raw_name)
            except DjangoValidationError as exc:
                return Response({"detail": exc.messages[0]}, status=400)
            profile.user.first_name = first_name[:150]
            profile.user.last_name = last_name[:150]
            profile.user.save(update_fields=["first_name", "last_name"])
        if "specialization" in data:
            profile.specialization = str(data["specialization"] or "")[:120]
            update_fields.append("specialization")
        if "bio" in data:
            profile.bio = str(data["bio"] or "")[:500]
            update_fields.append("bio")
        if "availability" in data:
            profile.availability = str(data["availability"] or "")[:160]
            update_fields.append("availability")
        if "phone" in data and _has_phone_column():
            profile.phone = str(data["phone"] or "")[:40]
            update_fields.append("phone")
        if "status" in data:
            raw_status = str(data.get("status") or "").strip().lower()
            if raw_status not in (
                TrainerProfile.Status.ACTIVE,
                TrainerProfile.Status.ON_LEAVE,
                TrainerProfile.Status.INACTIVE,
            ):
                return Response({"detail": "Status must be active, on_leave, or inactive."}, status=400)
            if raw_status == TrainerProfile.Status.ON_LEAVE and not _has_status_column():
                return Response({"detail": "Run python manage.py migrate to enable On Leave status."}, status=400)
            profile.is_active = raw_status == TrainerProfile.Status.ACTIVE
            update_fields.append("is_active")
            if _has_status_column():
                profile.status = raw_status
                update_fields.append("status")
        elif "is_active" in data:
            active = bool(data["is_active"])
            profile.is_active = active
            update_fields.append("is_active")
            if _has_status_column():
                profile.status = TrainerProfile.Status.ACTIVE if active else TrainerProfile.Status.INACTIVE
                update_fields.append("status")
        if "photo" in data:
            photo = data.get("photo")
            if photo is None:
                photo = ""
            if not isinstance(photo, str):
                return Response({"detail": "Invalid profile photo format."}, status=400)
            photo = photo.strip()
            allowed_presets = {"av-1", "av-2", "av-3", "av-4", "av-5", "av-6"}
            if photo and photo not in allowed_presets:
                if not photo.startswith("data:image/"):
                    return Response({"detail": "Profile photo must be an image."}, status=400)
                if len(photo) > 1_350_000:
                    return Response({"detail": "That photo is too large. Please pick one under 900 KB."}, status=400)
            profile.user.avatar_data = photo
            profile.user.save(update_fields=["avatar_data"])
        if update_fields:
            profile.save(update_fields=list(dict.fromkeys(update_fields)))
        payload = self._serialize(profile, user)
        payload["detail"] = "Profile updated successfully."
        return Response(payload)


class TrainerMembersView(APIView):
    """GET members currently assigned to the logged-in trainer."""

    permission_classes = [IsTrainerOrOwner]

    def get(self, request):
        user = _effective_trainer_user(request)
        profile = _get_trainer_profile_for_user(user)
        if profile is None:
            return Response([])
        today = timezone.localdate()
        assignments = (
            TrainerAssignment.objects.filter(trainer=profile, ended_at__isnull=True)
            .select_related("member__user")
            .order_by("-assigned_at")
        )
        res = []
        for a in assignments:
            m = a.member
            last_att = Attendance.objects.filter(member=m).order_by("-check_in_at").first()
            total_checkins = Attendance.objects.filter(member=m).count()
            today_in = Attendance.objects.filter(member=m, check_in_date=today).exists()
            is_act = m.is_active_on(today)
            days_rem = (m.expiry_date - today).days if m.expiry_date else None
            expiring_soon = bool(is_act and days_rem is not None and 0 <= days_rem <= 7)
            res.append({
                "id": m.pk,
                "user_id": m.user_id,
                "name": _name(m.user),
                "email": m.user.email,
                "phone": m.phone,
                "photo": getattr(m.user, "avatar_data", "") or "",
                "address": getattr(m, "address", ""),
                "membership_status": m.membership_status,
                "is_active": is_act,
                "days_remaining": days_rem,
                "expiring_soon": expiring_soon,
                "expiry_date": m.expiry_date.isoformat() if m.expiry_date else None,
                "date_joined": m.date_joined.isoformat() if m.date_joined else None,
                "assigned_at": a.assigned_at.isoformat() if a.assigned_at else None,
                "total_checkins": total_checkins,
                "last_checkin": last_att.check_in_at.isoformat() if last_att else None,
                "today_checked_in": today_in,
            })
        return Response(res)


class TrainerMemberDetailView(APIView):
    """GET detailed profile and attendance log for one assigned member."""

    permission_classes = [IsTrainerOrOwner]

    def get(self, request, pk):
        user = _effective_trainer_user(request)
        profile = _get_trainer_profile_for_user(user)
        assignment = (
            TrainerAssignment.objects.filter(trainer=profile, member_id=pk, ended_at__isnull=True)
            .select_related("member__user")
            .first()
        )
        if not assignment:
            if getattr(user, "role", "") == "OWNER":
                m = MemberProfile.objects.select_related("user").filter(pk=pk).first()
                if not m:
                    return Response({"detail": "Member not found."}, status=404)
            else:
                return Response({"detail": "Member not assigned to you."}, status=404)
        else:
            m = assignment.member

        today = timezone.localdate()
        attendances = Attendance.objects.filter(member=m).select_related("recorded_by").order_by("-check_in_at")[:40]
        att_rows = [
            {
                "id": att.pk,
                "check_in_at": att.check_in_at.isoformat(),
                "check_in_date": att.check_in_date.isoformat(),
                "recorded_by": _name(att.recorded_by),
            }
            for att in attendances
        ]
        is_act = m.is_active_on(today)
        days_rem = (m.expiry_date - today).days if m.expiry_date else None
        return Response({
            "id": m.pk,
            "user_id": m.user_id,
            "name": _name(m.user),
            "email": m.user.email,
            "phone": m.phone,
            "photo": getattr(m.user, "avatar_data", "") or "",
            "address": getattr(m, "address", ""),
            "membership_status": m.membership_status,
            "is_active": is_act,
            "days_remaining": days_rem,
            "expiring_soon": bool(is_act and days_rem is not None and 0 <= days_rem <= 7),
            "expiry_date": m.expiry_date.isoformat() if m.expiry_date else None,
            "date_joined": m.date_joined.isoformat() if m.date_joined else None,
            "assigned_at": assignment.assigned_at.isoformat() if assignment else None,
            "total_checkins": Attendance.objects.filter(member=m).count(),
            "today_checked_in": Attendance.objects.filter(member=m, check_in_date=today).exists(),
            "attendances": att_rows,
        })


class TrainerDashboardView(APIView):
    """GET aggregate stats, today's check-ins, announcements, and notif count for trainer dashboard."""

    permission_classes = [IsTrainerOrOwner]

    def get(self, request):
        user = _effective_trainer_user(request)
        profile = _get_trainer_profile_for_user(user)
        if profile is None:
            return Response({"detail": "Trainer profile not found."}, status=404)
        today = timezone.localdate()
        week_ago = today - timezone.timedelta(days=7)

        assignments = list(
            TrainerAssignment.objects.filter(trainer=profile, ended_at__isnull=True)
            .select_related("member__user")
        )
        assigned_ids = [a.member_id for a in assignments]
        assigned_count = len(assigned_ids)
        max_members = profile.max_members or 20
        cap_pct = round((assigned_count / max_members) * 100) if max_members else 0

        active_count = 0
        expiring_soon_count = 0
        expired_count = 0
        for a in assignments:
            m = a.member
            if m.is_active_on(today):
                if m.expiry_date is not None and 0 <= (m.expiry_date - today).days <= 7:
                    expiring_soon_count += 1
                else:
                    active_count += 1
            else:
                expired_count += 1

        today_checkins = Attendance.objects.filter(member_id__in=assigned_ids, check_in_date=today).count()
        week_checkins = Attendance.objects.filter(member_id__in=assigned_ids, check_in_date__gte=week_ago).count()

        recent_att = (
            Attendance.objects.filter(member_id__in=assigned_ids)
            .select_related("member__user")
            .order_by("-check_in_at")[:12]
        )
        recent_list = [
            {
                "id": a.pk,
                "member_id": a.member_id,
                "member_name": _name(a.member.user),
                "member_photo": getattr(a.member.user, "avatar_data", "") or "",
                "check_in_at": a.check_in_at.isoformat(),
                "check_in_date": a.check_in_date.isoformat(),
            }
            for a in recent_att
        ]

        announcements = (
            Announcement.objects.filter(
                status=Announcement.Status.PUBLISHED,
                audience__in=["ALL", "everyone", "EVERYONE", "trainers", "TRAINERS"],
            )
            .filter(Q(publish_on__isnull=True) | Q(publish_on__lte=today))
            .order_by("-pinned", "-publish_on", "-id")[:4]
        )
        ann_list = [
            {
                "id": ann.pk,
                "title": ann.title,
                "body": ann.message,
                "message": ann.message,
                "audience": "trainers" if str(ann.audience).lower() == "trainers" else "everyone",
                "event_date": ann.event_date.isoformat() if ann.event_date else None,
                "publish_on": ann.publish_on.isoformat() if ann.publish_on else None,
                "published_at": ann.published_at.isoformat() if ann.published_at else None,
                "pinned": ann.pinned,
            }
            for ann in announcements
        ]

        unread_count = Notification.objects.filter(recipient=user, read_at__isnull=True).count()
        assigned_members_list = [
            {"id": a.member_id, "name": _name(a.member.user)}
            for a in assignments
        ]

        today_dow = (today.weekday() + 1) % 7
        if _has_session_table():
            session_qs = TrainerSession.objects.filter(is_active=True)
            if services.has_trainer_session_date_column():
                session_qs = session_qs.filter(
                    Q(session_date=today) | Q(session_date__isnull=True, day_of_week=today_dow)
                )
            else:
                session_qs = session_qs.filter(day_of_week=today_dow)
            today_db_sessions = list(
                services.defer_missing_trainer_fields(
                    session_qs.select_related("trainer__user").order_by("start_time", "id"),
                    prefix="trainer__",
                )
            )
        else:
            today_db_sessions = []
        today_sessions_list = [_session_json(s, my_trainer_id=profile.pk) for s in today_db_sessions]
        my_today_classes = sum(1 for s in today_sessions_list if s["is_mine"])

        return Response({
            "trainer": {
                "id": profile.pk,
                "name": _name(profile.user),
                "specialization": profile.specialization,
                "bio": profile.bio,
                "availability": profile.availability,
            },
            "stats": {
                "assigned_members": assigned_count,
                "active_members": active_count,
                "expiring_soon_members": expiring_soon_count,
                "expired_members": expired_count,
                "max_members": max_members,
                "capacity_pct": min(100, cap_pct),
                "today_checkins": today_checkins,
                "week_checkins": week_checkins,
                "today_my_classes": my_today_classes,
                "today_all_classes": len(today_sessions_list),
                "is_full": assigned_count >= max_members,
                "is_active": profile.is_active,
            },
            "assigned_members": assigned_members_list,
            "today_sessions": today_sessions_list,
            "recent_attendances": recent_list,
            "announcements": ann_list,
            "unread_notifications": unread_count,
        })


def _build_attendance_series(request, assigned_ids, assigned_members):
    granularity_raw = request.query_params.get("granularity") or request.query_params.get("period") or "day"
    from_raw = request.query_params.get("from")
    to_raw = request.query_params.get("to")
    member_raw = request.query_params.get("member_id") or request.query_params.get("member") or "all"

    status_code, payload = services.build_trainer_attendance_series(
        assigned_ids=assigned_ids,
        assigned_members=assigned_members,
        granularity_raw=granularity_raw,
        from_raw=from_raw,
        to_raw=to_raw,
        member_raw=member_raw,
    )
    return Response(payload, status=status_code)


class TrainerAttendanceListView(APIView):
    """GET check-in logs or aggregated attendance analytics for members assigned to this trainer."""

    permission_classes = [IsTrainerOrOwner]

    def get(self, request):
        user = _effective_trainer_user(request)
        profile = _get_trainer_profile_for_user(user)
        assigned_ids, assigned_members = services.get_trainer_assigned_members(profile)

        if any(k in request.query_params for k in ("granularity", "period", "from", "to", "member_id", "member")):
            return _build_attendance_series(request, assigned_ids, assigned_members)

        raw_date = request.query_params.get("date")
        try:
            day = timezone.datetime.fromisoformat(raw_date).date() if raw_date else timezone.localdate()
        except (ValueError, TypeError):
            day = timezone.localdate()

        filter_mode = str(request.query_params.get("filter") or "all").strip().lower()
        if filter_mode == "mine":
            qs = Attendance.objects.filter(check_in_date=day, member_id__in=assigned_ids)
        else:
            qs = Attendance.objects.filter(check_in_date=day)

        qs = qs.select_related("member__user", "recorded_by").order_by("-check_in_at")

        all_day_rows = list(Attendance.objects.filter(check_in_date=day))
        total_day_count = len(all_day_rows)
        my_day_count = sum(1 for a in all_day_rows if a.member_id in assigned_ids)
        morning_count = 0
        evening_count = 0
        for a in all_day_rows:
            local_dt = timezone.localtime(a.check_in_at)
            if local_dt.hour < 12:
                morning_count += 1
            else:
                evening_count += 1

        rows = [
            {
                "id": a.pk,
                "member_id": a.member_id,
                "member_name": _name(a.member.user),
                "member_photo": getattr(a.member.user, "avatar_data", "") or "",
                "member_phone": a.member.phone,
                "membership_status": a.member.membership_status,
                "is_my_member": a.member_id in assigned_ids,
                "check_in_at": a.check_in_at.isoformat(),
                "check_in_date": a.check_in_date.isoformat(),
                "recorded_by": _name(a.recorded_by),
            }
            for a in qs
        ]
        return Response({
            "date": day.isoformat(),
            "total": total_day_count,
            "my_members_count": my_day_count,
            "morning_count": morning_count,
            "evening_count": evening_count,
            "assigned_members": assigned_members,
            "attendances": rows,
        })


class TrainerCheckInView(APIView):
    """POST /api/trainer/attendance/check-in/ with {"member_id": n} or {"qr_code": "PROFIT:M202601"}."""

    permission_classes = [IsTrainerOrOwner]

    @staticmethod
    def _resolve_member_id(data):
        raw_id = data.get("member_id")
        if raw_id is not None and str(raw_id).strip() != "":
            try:
                val = int(raw_id)
                return val if val > 0 else None
            except (TypeError, ValueError):
                return None

        raw_qr = str(data.get("qr_code") or data.get("member_code") or "").strip()
        if not raw_qr:
            return None
        cleaned = re.sub(r"^PROFIT:", "", raw_qr, flags=re.IGNORECASE).strip()
        match = re.match(r"^M(\d+)$", cleaned, flags=re.IGNORECASE)
        if not match:
            return None
        pk = int(match.group(1)) - 202600
        return pk if pk > 0 else None

    def post(self, request):
        user = _effective_trainer_user(request)
        member_id = self._resolve_member_id(request.data)
        if member_id is None:
            return Response({"detail": "Valid member_id or QR code is required."}, status=400)

        member = MemberProfile.objects.select_related("user").filter(pk=member_id).first()
        if member is None:
            return Response({"detail": "Member not found."}, status=404)
        try:
            record = check_in_member(member, recorded_by=user)
        except DjangoValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=400)

        notify(
            user,
            f"Attendance logged: {_name(member.user)}",
            kind=Notification.Kind.TRAINER,
            body=f"{_name(member.user)} checked in on {record.check_in_date.isoformat()}.",
            link="/trainer/attendance",
        )

        return Response({
            "id": record.pk,
            "member_id": member.pk,
            "member_name": _name(member.user),
            "check_in_at": record.check_in_at.isoformat(),
            "check_in_date": record.check_in_date.isoformat(),
            "recorded_by": _name(user),
            "detail": f"{_name(member.user)} checked in successfully.",
        })


class TrainerAnnouncementsView(APIView):
    """GET /api/trainer/announcements/ -> published announcements visible to trainers with stats."""

    permission_classes = [IsTrainerOrOwner]

    def get(self, request):
        today = timezone.localdate()
        qs = (
            Announcement.objects.filter(
                status=Announcement.Status.PUBLISHED,
                audience__in=["ALL", "everyone", "EVERYONE", "trainers", "TRAINERS"],
            )
            .filter(Q(publish_on__isnull=True) | Q(publish_on__lte=today))
            .order_by("-pinned", "-publish_on", "-id")
        )
        all_rows = list(qs)
        total_count = len(all_rows)
        pinned_count = sum(1 for a in all_rows if a.pinned)
        trainers_only_count = sum(1 for a in all_rows if str(a.audience).lower() == "trainers")
        upcoming_events_count = sum(
            1 for a in all_rows if getattr(a, "event_date", None) and a.event_date >= today
        )

        items = [
            {
                "id": ann.pk,
                "title": ann.title,
                "body": ann.message,
                "message": ann.message,
                "audience": "trainers" if str(ann.audience).lower() == "trainers" else "everyone",
                "event_date": ann.event_date.isoformat() if getattr(ann, "event_date", None) else None,
                "publish_on": ann.publish_on.isoformat() if ann.publish_on else None,
                "published_at": ann.published_at.isoformat() if ann.published_at else None,
                "created_at": ann.created_at.isoformat() if ann.created_at else None,
                "pinned": ann.pinned,
            }
            for ann in all_rows
        ]
        return Response({
            "items": items,
            "stats": {
                "total": total_count,
                "pinned": pinned_count,
                "trainers_only": trainers_only_count,
                "upcoming_events": upcoming_events_count,
            },
        })


DAY_NAMES = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")
_TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


def _session_json(session, *, my_trainer_id=None):
    raw_date = session.session_date if services.has_trainer_session_date_column() else None
    has_st = services.has_session_type_columns()
    sess_type = getattr(session, "session_type", TrainerSession.SessionType.GROUP) if has_st else (
        TrainerSession.SessionType.ONE_ON_ONE if session.capacity == 1 else TrainerSession.SessionType.GROUP
    )
    sess_status = getattr(session, "status", TrainerSession.Status.SCHEDULED) if has_st else TrainerSession.Status.SCHEDULED
    assigned_member_id = None
    assigned_member_name = None
    if sess_type == TrainerSession.SessionType.ONE_ON_ONE and services.has_session_booking_table():
        qs = SessionBooking.objects.filter(
            session=session,
            status=SessionBooking.Status.BOOKED,
        ).select_related("member__user")
        if raw_date is not None:
            qs = qs.filter(booking_date=raw_date)
        booking = qs.order_by("-created_at").first()
        if booking is not None:
            assigned_member_id = booking.member_id
            assigned_member_name = _name(booking.member.user)
    return {
        "id": session.pk,
        "trainer_id": session.trainer_id,
        "dow": session.day_of_week,
        "day": DAY_NAMES[session.day_of_week] if 0 <= session.day_of_week <= 6 else "",
        "date": raw_date.isoformat() if raw_date else None,
        "time": session.start_time,
        "mins": session.duration_mins,
        "name": session.name,
        "session_type": sess_type,
        "status": sess_status,
        "coach": _name(session.trainer.user),
        "cap": 1 if sess_type == TrainerSession.SessionType.ONE_ON_ONE else session.capacity,
        "room": session.room or "Main Floor",
        "notes": session.notes or "",
        "assigned_member_id": assigned_member_id,
        "assigned_member_name": assigned_member_name,
        "is_mine": bool(my_trainer_id is not None and session.trainer_id == my_trainer_id),
    }


def _sync_one_on_one_booking(session, raw_member_id):
    """Sync the optional booked member on a One-on-One session atomically."""
    if not services.has_session_booking_table():
        return None
    sess_type = getattr(session, "session_type", TrainerSession.SessionType.GROUP)
    booking_date = session.session_date if services.has_trainer_session_date_column() else None
    if booking_date is None:
        return None

    # Switching to Group leaves any previous 1-on-1 auto-assignment intact only if still valid;
    # clearing on blank/None cancels the 1-on-1 booking for this date.
    if sess_type != TrainerSession.SessionType.ONE_ON_ONE:
        return None

    if raw_member_id in (None, "", "null"):
        SessionBooking.objects.filter(
            session=session,
            booking_date=booking_date,
            status=SessionBooking.Status.BOOKED,
        ).update(status=SessionBooking.Status.CANCELLED)
        return None

    try:
        member_id = int(raw_member_id)
    except (TypeError, ValueError):
        raise ValidationError({"detail": "Invalid member selected for One-on-One session."})

    assignment = (
        TrainerAssignment.objects.filter(
            trainer=session.trainer,
            member_id=member_id,
            ended_at__isnull=True,
        )
        .select_related("member__user")
        .first()
    )
    if assignment is None:
        raise ValidationError({"detail": "Select a member who is currently assigned to your roster."})

    member = assignment.member
    already = SessionBooking.objects.filter(
        session=session,
        member=member,
        booking_date=booking_date,
        status=SessionBooking.Status.BOOKED,
    ).exists()
    if already:
        return member

    # Replace any other member booked on this 1-on-1 slot before booking the newly chosen member
    SessionBooking.objects.filter(
        session=session,
        booking_date=booking_date,
        status=SessionBooking.Status.BOOKED,
    ).exclude(member=member).update(status=SessionBooking.Status.CANCELLED)

    services.book_member_session(session, member, booking_date)
    return member


def _validate_session_payload(data, *, partial=False):
    fields = {}
    if not partial or "name" in data:
        name = str(data.get("name") or "").strip()
        if not name:
            raise ValidationError({"detail": "Session name is required."})
        fields["name"] = name[:120]

    if services.has_session_type_columns():
        if not partial or "session_type" in data:
            raw_type = str(data.get("session_type") or TrainerSession.SessionType.GROUP).strip().lower()
            if raw_type not in (TrainerSession.SessionType.ONE_ON_ONE, TrainerSession.SessionType.GROUP):
                raise ValidationError({"detail": "Session type must be one_on_one or group."})
            fields["session_type"] = raw_type
        if "status" in data:
            raw_st = str(data.get("status") or "").strip().lower()
            valid_st = (
                TrainerSession.Status.SCHEDULED,
                TrainerSession.Status.DELAYED,
                TrainerSession.Status.COMPLETED,
                TrainerSession.Status.CANCELLED,
            )
            if raw_st not in valid_st:
                raise ValidationError({"detail": "Status must be scheduled, delayed, completed, or cancelled."})
            fields["status"] = raw_st

    has_date = "session_date" in data or "date" in data
    parsed_date = None
    if has_date:
        raw_date = (data.get("session_date") if "session_date" in data else data.get("date"))
        raw_date_str = str(raw_date or "").strip()
        if raw_date_str:
            try:
                parsed_date = date.fromisoformat(raw_date_str)
            except ValueError:
                raise ValidationError({"detail": "Date must be in YYYY-MM-DD format."})
            if not partial and parsed_date < timezone.localdate():
                raise ValidationError({"detail": "Session date cannot be in the past."})
            if services.has_trainer_session_date_column():
                fields["session_date"] = parsed_date
        elif services.has_trainer_session_date_column():
            fields["session_date"] = None

    has_dow = "day_of_week" in data or "dow" in data
    if parsed_date is not None:
        fields["day_of_week"] = (parsed_date.weekday() + 1) % 7
    elif not partial or has_dow:
        raw_dow = data.get("day_of_week") if "day_of_week" in data else data.get("dow")
        try:
            dow = int(raw_dow)
        except (TypeError, ValueError):
            dow = -1
        if not 0 <= dow <= 6:
            raise ValidationError({"detail": "Pick a valid day of the week (Sunday to Saturday)."})
        fields["day_of_week"] = dow

    has_time = "start_time" in data or "time" in data
    if not partial or has_time:
        raw_time = str(
            (data.get("start_time") if "start_time" in data else data.get("time")) or ""
        ).strip()
        if not _TIME_RE.match(raw_time):
            raise ValidationError({"detail": "Start time must be in 24-hour HH:MM format (e.g. 06:30)."})
        fields["start_time"] = raw_time

    has_mins = "duration_mins" in data or "mins" in data
    if has_mins or not partial:
        raw_mins = (
            data.get("duration_mins")
            if "duration_mins" in data
            else data.get("mins", 45)
        )
        try:
            mins = int(raw_mins)
        except (TypeError, ValueError):
            mins = -1
        if not 15 <= mins <= 240:
            raise ValidationError({"detail": "Duration must be between 15 and 240 minutes."})
        fields["duration_mins"] = mins

    has_cap = "capacity" in data or "cap" in data
    if has_cap or not partial:
        raw_cap = (
            data.get("capacity")
            if "capacity" in data
            else data.get("cap", 12)
        )
        try:
            cap = int(raw_cap)
        except (TypeError, ValueError):
            cap = -1
        if not 1 <= cap <= 100:
            raise ValidationError({"detail": "Capacity must be between 1 and 100 athletes."})
        fields["capacity"] = cap

    if "room" in data or not partial:
        room = str(data.get("room") or "Main Floor").strip() or "Main Floor"
        fields["room"] = room[:80]

    if "notes" in data or not partial:
        fields["notes"] = str(data.get("notes") or "").strip()[:300]

    return fields


class TrainerScheduleView(APIView):
    """GET database-backed weekly sessions, and POST a schedule update note to assigned members."""

    permission_classes = [IsTrainerOrOwner]

    def get(self, request):
        user = _effective_trainer_user(request)
        profile = _get_trainer_profile_for_user(user)
        coach_name = _name(profile.user) if profile else _name(user)
        today = timezone.localdate()
        assigned_members = []
        if profile:
            assignments = (
                TrainerAssignment.objects.filter(trainer=profile, ended_at__isnull=True)
                .select_related("member__user")
                .order_by("-assigned_at")
            )
            for a in assignments:
                m = a.member
                today_in = Attendance.objects.filter(member=m, check_in_date=today).exists()
                assigned_members.append({
                    "id": m.pk,
                    "name": _name(m.user),
                    "email": m.user.email,
                    "photo": getattr(m.user, "avatar_data", "") or "",
                    "membership_status": m.membership_status,
                    "is_active": m.is_active_on(today),
                    "today_checked_in": today_in,
                })

        my_trainer_id = profile.pk if profile else None
        db_sessions = (
            services.defer_missing_trainer_fields(
                TrainerSession.objects.filter(is_active=True)
                .select_related("trainer__user")
                .order_by("day_of_week", "start_time", "id"),
                prefix="trainer__",
            )
            if _has_session_table()
            else []
        )
        sessions = [_session_json(s, my_trainer_id=my_trainer_id) for s in db_sessions]

        my_sessions_count = sum(1 for s in sessions if s["is_mine"])
        # Convert Python weekday (Mon=0..Sun=6) to JS dow (Sun=0..Sat=6)
        today_dow = (today.weekday() + 1) % 7
        today_iso = today.isoformat()
        today_all_count = sum(
            1 for s in sessions if (s["date"] == today_iso if s.get("date") else s["dow"] == today_dow)
        )
        today_my_count = sum(
            1 for s in sessions if s["is_mine"] and (s["date"] == today_iso if s.get("date") else s["dow"] == today_dow)
        )

        has_cfg = services.has_trainer_config_columns()
        return Response({
            "coach_name": coach_name,
            "availability": profile.availability if profile else "",
            "specialization": profile.specialization if profile else "",
            "specializations": services.trainer_specializations_list(profile) if profile else [],
            "standard_specializations": active_specializations_list(),
            "trainer_config": {
                "specializations": services.trainer_specializations_list(profile) if profile else [],
                "available_days": list(getattr(profile, "available_days", None) or []) if (profile and has_cfg) else [],
                "available_start": str(getattr(profile, "available_start", "") or "") if (profile and has_cfg) else "",
                "available_end": str(getattr(profile, "available_end", "") or "") if (profile and has_cfg) else "",
                "offers_one_on_one": bool(getattr(profile, "offers_one_on_one", True)) if (profile and has_cfg) else True,
                "offers_group": bool(getattr(profile, "offers_group", True)) if (profile and has_cfg) else True,
                "session_capacity": int(getattr(profile, "session_capacity", 20) or 20) if (profile and has_cfg) else 20,
                "max_members": int(profile.max_members) if profile else 20,
            },
            "sessions": sessions,
            "assigned_members": assigned_members,
            "stats": {
                "total_weekly_sessions": len(sessions),
                "my_weekly_sessions": my_sessions_count,
                "today_sessions_count": today_my_count,
                "today_all_sessions_count": today_all_count,
                "assigned_count": len(assigned_members),
            },
        })

    def post(self, request):
        user = _effective_trainer_user(request)
        note = str(request.data.get("note") or "").strip()
        session_name = str(request.data.get("session_name") or "Schedule Update").strip()[:120]
        raw_member_id = request.data.get("member_id")
        if not note:
            return Response({"detail": "Note content is required."}, status=400)
        if len(note) > 500:
            return Response({"detail": "Note must be 500 characters or fewer."}, status=400)

        profile = _get_trainer_profile_for_user(user)
        if not profile:
            return Response({"detail": "Trainer profile not found."}, status=404)

        assignments = (
            TrainerAssignment.objects.filter(trainer=profile, ended_at__isnull=True)
            .select_related("member__user")
        )
        if raw_member_id and str(raw_member_id).lower() != "all":
            try:
                target_id = int(raw_member_id)
            except (TypeError, ValueError):
                return Response({"detail": "Invalid member_id."}, status=400)
            assignments = assignments.filter(member_id=target_id)
            if not assignments.exists():
                return Response({"detail": "That member is not assigned to you."}, status=403)

        member_users = [a.member.user for a in assignments]
        coach_label = _name(profile.user)

        if member_users:
            notify_many(
                member_users,
                title=f"Schedule Update: {session_name}",
                kind=Notification.Kind.TRAINER,
                body=f"{coach_label}: {note}",
                link="/member-home#schedule",
            )
        User = get_user_model()
        owner_users = list(
            User.objects.filter(role=Role.OWNER, is_active=True).exclude(pk=user.pk)
        )
        if owner_users:
            notify_many(
                owner_users,
                title=f"Trainer schedule update: {session_name}",
                kind=Notification.Kind.TRAINER,
                body=f"{coach_label}: {note[:140]}",
                link="/trainers#schedules",
            )
        notify(
            user,
            title=f"Schedule update sent: {session_name}",
            kind=Notification.Kind.TRAINER,
            body=f"Broadcast delivered to {len(member_users)} athlete{'s' if len(member_users) != 1 else ''}: {note[:140]}",
            link="/trainer/schedule",
        )
        return Response({
            "detail": f"Schedule update sent to {len(member_users)} athlete{'s' if len(member_users) != 1 else ''}.",
            "recipient_count": len(member_users),
            "session_name": session_name,
            "note": note,
            "sent_at": timezone.now().isoformat(),
        })


class TrainerSessionListCreateView(APIView):
    """GET all active sessions; POST creates a coaching session owned by the signed-in trainer."""

    permission_classes = [IsTrainerOrOwner]

    def get(self, request):
        user = _effective_trainer_user(request)
        profile = _get_trainer_profile_for_user(user)
        my_id = profile.pk if profile else None
        if not _has_session_table():
            return Response({"items": []})
        rows = services.defer_missing_trainer_fields(
            TrainerSession.objects.filter(is_active=True)
            .select_related("trainer__user")
            .order_by("day_of_week", "start_time", "id"),
            prefix="trainer__",
        )
        return Response({"items": [_session_json(s, my_trainer_id=my_id) for s in rows]})

    def post(self, request):
        if not _has_session_table():
            return Response({"detail": "Run python manage.py migrate to enable scheduled sessions."}, status=503)
        user = _effective_trainer_user(request)
        target_id = (request.data or {}).get("trainer_id") if isinstance(request.data, dict) else None
        if getattr(user, "role", "") == "OWNER" and target_id:
            profile = _trainer_qs().filter(pk=target_id).first()
        else:
            profile = _get_trainer_profile_for_user(user)
        if profile is None:
            return Response({"detail": "Trainer profile not found."}, status=404)
        raw_data = request.data or {}
        fields = _validate_session_payload(raw_data, partial=False)
        try:
            services.validate_session_against_trainer(profile, fields)
        except DjangoValidationError as exc:
            _fail(exc)

        assigned_member_obj = None
        with transaction.atomic():
            session = TrainerSession.objects.create(trainer=profile, **fields)
            if "assigned_member_id" in raw_data and raw_data.get("assigned_member_id") not in (None, "", "null"):
                try:
                    assigned_member_obj = _sync_one_on_one_booking(session, raw_data.get("assigned_member_id"))
                except DjangoValidationError as exc:
                    _fail(exc)

        coach_label = _name(profile.user)
        day_label = dict(TrainerSession.DAY_CHOICES).get(session.day_of_week, session.day_of_week)
        time_label = session.start_time.strftime("%I:%M %p").lstrip("0") if hasattr(session.start_time, "strftime") else str(session.start_time)

        User = get_user_model()
        owner_users = list(
            User.objects.filter(role=Role.OWNER, is_active=True).exclude(pk=user.pk)
        )
        if owner_users:
            notify_many(
                owner_users,
                title=f"New training session: {session.name}",
                kind=Notification.Kind.TRAINER,
                body=f"{coach_label} scheduled {session.name} ({day_label}, {time_label} · {session.room}).",
                link="/trainers#schedules",
            )

        if assigned_member_obj is not None:
            notify_many(
                [assigned_member_obj.user],
                title=f"1-on-1 session booked: {session.name}",
                kind=Notification.Kind.TRAINER,
                body=f"{coach_label} scheduled a One-on-One {session.name} session for you on {day_label} at {time_label} ({session.room}).",
                link="/member-home#schedule",
            )
        else:
            assigned_members = list(
                User.objects.filter(
                    member_profile__trainer_assignments__trainer=profile,
                    member_profile__trainer_assignments__ended_at__isnull=True,
                    is_active=True,
                ).distinct()
            )
            if assigned_members:
                notify_many(
                    assigned_members,
                    title=f"New training session: {session.name}",
                    kind=Notification.Kind.TRAINER,
                    body=f"{coach_label} added {session.name} on {day_label} at {time_label} ({session.room}).",
                    link="/member-home#schedule",
                )

        return Response(_session_json(session, my_trainer_id=profile.pk), status=201)


class TrainerSessionDetailView(APIView):
    """PATCH or DELETE a coaching session (only the owning trainer or Owner may modify it)."""

    permission_classes = [IsTrainerOrOwner]

    def _get_owned_session(self, request, pk):
        if not _has_session_table():
            return None, None, Response({"detail": "Run python manage.py migrate to enable scheduled sessions."}, status=503)
        user = _effective_trainer_user(request)
        profile = _get_trainer_profile_for_user(user)
        session = (
            services.defer_missing_trainer_fields(
                TrainerSession.objects.filter(pk=pk, is_active=True)
                .select_related("trainer__user"),
                prefix="trainer__",
            )
            .first()
        )
        if session is None:
            return None, None, Response({"detail": "Session not found."}, status=404)
        is_owner = getattr(user, "role", "") == "OWNER"
        if not is_owner and (profile is None or session.trainer_id != profile.pk):
            return None, None, Response(
                {"detail": "You can only modify your own coaching sessions."},
                status=403,
            )
        return session, profile, None

    def patch(self, request, pk):
        session, profile, err = self._get_owned_session(request, pk)
        if err is not None:
            return err
        raw_data = request.data or {}
        fields = _validate_session_payload(raw_data, partial=True)
        has_member_field = "assigned_member_id" in raw_data
        if not fields and not has_member_field:
            return Response({"detail": "Provide at least one field to update."}, status=400)
        if fields:
            try:
                services.validate_session_against_trainer(session.trainer, fields, existing=session)
            except DjangoValidationError as exc:
                _fail(exc)
        with transaction.atomic():
            if fields:
                for key, value in fields.items():
                    setattr(session, key, value)
                session.save(update_fields=[*fields.keys(), "updated_at"])
            if has_member_field:
                try:
                    _sync_one_on_one_booking(session, raw_data.get("assigned_member_id"))
                except DjangoValidationError as exc:
                    _fail(exc)

        coach_label = _name(session.trainer.user)
        day_label = dict(TrainerSession.DAY_CHOICES).get(session.day_of_week, session.day_of_week)
        time_label = session.start_time.strftime("%I:%M %p").lstrip("0") if hasattr(session.start_time, "strftime") else str(session.start_time)
        User = get_user_model()
        assigned_members = list(
            User.objects.filter(
                member_profile__trainer_assignments__trainer=session.trainer,
                member_profile__trainer_assignments__ended_at__isnull=True,
                is_active=True,
            ).distinct()
        )
        if assigned_members:
            notify_many(
                assigned_members,
                title=f"Schedule update: {session.name}",
                kind=Notification.Kind.TRAINER,
                body=f"{coach_label} updated {session.name} to {day_label} at {time_label} ({session.room}).",
                link="/dashboard#schedule",
            )

        my_id = profile.pk if profile else None
        return Response(_session_json(session, my_trainer_id=my_id))

    def delete(self, request, pk):
        session, _profile, err = self._get_owned_session(request, pk)
        if err is not None:
            return err
        session_name = session.name
        coach_label = _name(session.trainer.user)
        trainer_profile = session.trainer
        session.delete()

        User = get_user_model()
        assigned_members = list(
            User.objects.filter(
                member_profile__trainer_assignments__trainer=trainer_profile,
                member_profile__trainer_assignments__ended_at__isnull=True,
                is_active=True,
            ).distinct()
        )
        if assigned_members:
            notify_many(
                assigned_members,
                title=f"Schedule update: {session_name} cancelled",
                kind=Notification.Kind.TRAINER,
                body=f"{coach_label} removed {session_name} from the weekly schedule.",
                link="/dashboard#schedule",
            )
        return Response({"deleted": pk, "detail": "Session removed from schedule."})


class MemberSessionBookView(APIView):
    """POST books a member into a TrainerSession; DELETE cancels that booking."""

    permission_classes = [IsMember, MemberAccess]

    def _parse_booking_date(self, request):
        raw = ""
        if isinstance(request.data, dict):
            raw = request.data.get("date") or request.data.get("booking_date") or ""
        if not raw:
            raw = request.query_params.get("date") or ""
        raw_str = str(raw or "").strip()
        if not raw_str:
            raise ValidationError({"detail": "Booking date (YYYY-MM-DD) is required."})
        try:
            return date.fromisoformat(raw_str)
        except ValueError:
            raise ValidationError({"detail": "Booking date must be in YYYY-MM-DD format."})

    def post(self, request, pk):
        if not _has_session_table() or not services.has_session_booking_table():
            return Response({"detail": "Run python manage.py migrate to enable session bookings."}, status=503)
        profile = _member_profile(request.user)
        if profile is None:
            return Response({"detail": "No membership profile found."}, status=404)
        session = services.defer_missing_trainer_fields(
            TrainerSession.objects.filter(pk=pk, is_active=True).select_related("trainer__user"),
            prefix="trainer__",
        ).first()
        if session is None:
            return Response({"detail": "Session not found."}, status=404)
        booking_date = self._parse_booking_date(request)
        try:
            booking = services.book_member_session(session, profile, booking_date)
        except DjangoValidationError as exc:
            _fail(exc)
        return Response({
            "id": booking.pk,
            "session_id": session.pk,
            "date": booking.booking_date.isoformat(),
            "status": booking.status,
            "detail": f"Booked {session.name} on {booking.booking_date.isoformat()}.",
        }, status=201)

    def delete(self, request, pk):
        if not _has_session_table() or not services.has_session_booking_table():
            return Response({"detail": "Run python manage.py migrate to enable session bookings."}, status=503)
        profile = _member_profile(request.user)
        if profile is None:
            return Response({"detail": "No membership profile found."}, status=404)
        session = TrainerSession.objects.filter(pk=pk).first()
        if session is None:
            return Response({"detail": "Session not found."}, status=404)
        booking_date = self._parse_booking_date(request)
        cancelled = services.cancel_member_session_booking(session, profile, booking_date)
        if not cancelled:
            return Response({"detail": "No active booking found for that date."}, status=404)
        return Response({"detail": "Booking cancelled.", "session_id": session.pk, "date": booking_date.isoformat()})


class TrainerNotificationListView(APIView):
    """GET /api/trainer/notifications/ -> notifications for the active trainer with stats."""

    permission_classes = [IsTrainerOrOwner]

    def get(self, request):
        user = _effective_trainer_user(request)
        try:
            limit = min(max(int(request.query_params.get("limit", 40)), 1), 100)
        except ValueError:
            limit = 40
        kind = str(request.query_params.get("kind") or "").strip()
        unread_only = str(request.query_params.get("unread") or "").strip().lower() in ("1", "true", "yes")
        return Response(
            build_notification_payload(
                user,
                limit=limit,
                kind=kind,
                unread_only=unread_only,
            )
        )


class TrainerNotificationReadView(APIView):
    """POST /api/trainer/notifications/<int:pk>/read/"""

    permission_classes = [IsTrainerOrOwner]

    def post(self, request, pk):
        user = _effective_trainer_user(request)
        try:
            note = mark_read(user, pk)
        except LookupError:
            return Response({"detail": "Notification not found."}, status=404)
        return Response({
            "id": note.pk,
            "read": True,
            "read_at": note.read_at.isoformat() if note.read_at else None,
            "unread": unread_count(user),
        })


class TrainerNotificationReadAllView(APIView):
    """POST /api/trainer/notifications/read-all/"""

    permission_classes = [IsTrainerOrOwner]

    def post(self, request):
        user = _effective_trainer_user(request)
        mark_all_read(user)
        return Response({"unread": 0})


class TrainerNotificationDeleteView(APIView):
    """DELETE /api/trainer/notifications/<int:pk>/"""

    permission_classes = [IsTrainerOrOwner]

    def delete(self, request, pk):
        user = _effective_trainer_user(request)
        try:
            delete_notification(user, pk)
        except LookupError:
            return Response({"detail": "Notification not found."}, status=404)
        return Response({"deleted": pk, "unread": unread_count(user)})


def active_specializations_list():
    """Return standard specializations merged with active Owner-added database rows."""
    names = list(STANDARD_SPECIALIZATIONS)
    seen = {n.lower() for n in names}
    try:
        for row in Specialization.objects.filter(is_active=True).order_by("name", "id"):
            nm = (row.name or "").strip()
            if nm and nm.lower() not in seen:
                names.append(nm)
                seen.add(nm.lower())
    except Exception:
        pass
    return names


class StaffSpecializationListCreateView(APIView):
    """GET all specializations (merged with defaults); POST add a new one (Owner only)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not getattr(request.user, "is_active", False):
            return Response({"detail": "Account is inactive."}, status=403)
        custom = []
        try:
            custom = [
                {"id": s.pk, "name": s.name, "is_active": bool(s.is_active)}
                for s in Specialization.objects.all().order_by("name", "id")
            ]
        except Exception:
            custom = []
        return Response({
            "specializations": active_specializations_list(),
            "custom": custom,
        })

    def post(self, request):
        if not IsOwner().has_permission(request, self):
            return Response({"detail": "Owner access required."}, status=403)
        name = str((request.data or {}).get("name") or "").strip()
        if not name:
            return Response({"detail": "Enter a specialization name."}, status=400)
        if len(name) > 60:
            return Response({"detail": "Specialization name must be 60 characters or fewer."}, status=400)
        existing_lower = {n.lower() for n in STANDARD_SPECIALIZATIONS}
        if name.lower() in existing_lower:
            return Response({"detail": f"'{name}' is already in the standard list."}, status=400)
        try:
            dup = Specialization.objects.filter(name__iexact=name).first()
            if dup is not None:
                if not dup.is_active:
                    dup.is_active = True
                    dup.save(update_fields=["is_active"])
                    return Response({"id": dup.pk, "name": dup.name, "is_active": True, "specializations": active_specializations_list()})
                return Response({"detail": f"'{dup.name}' already exists."}, status=400)
            spec = Specialization.objects.create(name=name, created_by=request.user)
        except Exception:
            return Response(
                {"detail": "Specialization table is not in the database yet. Run 'python manage.py migrate' first."},
                status=400,
            )
        return Response({"id": spec.pk, "name": spec.name, "is_active": True, "specializations": active_specializations_list()}, status=201)


class StaffSpecializationArchiveView(APIView):
    """POST /api/staff/specializations/<pk>/archive/ — Owner-only archive/restore (never deletes)."""

    permission_classes = [IsOwner]

    def post(self, request, pk):
        spec = Specialization.objects.filter(pk=pk).first()
        if spec is None:
            return Response({"detail": "Specialization not found."}, status=404)
        restore = bool((request.data or {}).get("restore", False))
        spec.is_active = restore
        spec.save(update_fields=["is_active"])
        return Response({"id": spec.pk, "name": spec.name, "is_active": bool(spec.is_active), "specializations": active_specializations_list()})


class TrainerNotificationClearView(APIView):
    """POST /api/trainer/notifications/clear/"""

    permission_classes = [IsTrainerOrOwner]

    def post(self, request):
        user = _effective_trainer_user(request)
        read_only = bool(request.data.get("read_only", False))
        cleared = clear_notifications(user, read_only=read_only)
        return Response({"cleared": cleared, "unread": unread_count(user)})


def _serialize_feedback(fb):
    trainer_user = getattr(fb.trainer, "user", None)
    member_user = getattr(fb.member, "user", None)
    author = fb.author
    return {
        "id": fb.pk,
        "direction": fb.direction,
        "rating": fb.rating,
        "comment": fb.comment,
        "trainer_id": fb.trainer_id,
        "trainer_name": _name(trainer_user) if trainer_user else "",
        "member_id": fb.member_id,
        "member_name": _name(member_user) if member_user else "",
        "author_name": _name(author) if author else "",
        "created_at": fb.created_at.isoformat() if fb.created_at else None,
    }


class TrainerFeedbackView(APIView):
    """GET / POST /api/trainer/feedback/ — two-way feedback between members and their assigned trainer."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if not getattr(user, "is_active", False):
            return Response({"detail": "Account is inactive."}, status=403)
        role = getattr(user, "role", "")
        qs = TrainerFeedback.objects.select_related(
            "trainer__user", "member__user", "author"
        ).order_by("-created_at")

        if role == Role.MEMBER:
            mp = getattr(user, "member_profile", None)
            if not mp:
                return Response({"items": []})
            qs = qs.filter(member=mp)
        elif role == Role.TRAINER:
            tp = getattr(user, "trainer_profile", None)
            if not tp:
                return Response({"items": []})
            qs = qs.filter(trainer=tp)
            mid = request.query_params.get("member_id")
            if mid:
                try:
                    qs = qs.filter(
                        member_id=int(mid),
                        direction=TrainerFeedback.Direction.TRAINER_TO_MEMBER,
                    )
                except (TypeError, ValueError):
                    return Response({"detail": "Invalid member_id."}, status=400)
        elif role == Role.OWNER:
            tid = request.query_params.get("trainer_id")
            mid = request.query_params.get("member_id")
            if tid:
                try:
                    qs = qs.filter(trainer_id=int(tid))
                except (TypeError, ValueError):
                    return Response({"detail": "Invalid trainer_id."}, status=400)
            if mid:
                try:
                    qs = qs.filter(member_id=int(mid))
                except (TypeError, ValueError):
                    return Response({"detail": "Invalid member_id."}, status=400)
        else:
            return Response({"detail": "Forbidden."}, status=403)

        try:
            seen_m2t = set()
            items = []
            for fb in qs[:100]:
                if fb.direction == TrainerFeedback.Direction.MEMBER_TO_TRAINER:
                    key = (fb.trainer_id, fb.member_id)
                    if key in seen_m2t:
                        continue
                    seen_m2t.add(key)
                row = _serialize_feedback(fb)
                if role == Role.TRAINER and fb.direction == TrainerFeedback.Direction.MEMBER_TO_TRAINER:
                    row["member_id"] = None
                    row["member_name"] = "Anonymous"
                    row["author_name"] = "Anonymous"
                items.append(row)
                if len(items) >= 50:
                    break
        except Exception:
            items = []
        return Response({"items": items})

    def post(self, request):
        user = request.user
        if not getattr(user, "is_active", False):
            return Response({"detail": "Account is inactive."}, status=403)
        role = getattr(user, "role", "")
        data = request.data or {}
        comment = str(data.get("comment") or "").strip()
        if not comment:
            return Response({"detail": "Please write a short feedback message."}, status=400)
        if len(comment) > 1000:
            return Response({"detail": "Feedback must be 1000 characters or fewer."}, status=400)

        raw_rating = data.get("rating")
        rating = None
        if raw_rating not in (None, ""):
            try:
                rating = int(raw_rating)
            except (TypeError, ValueError):
                return Response({"detail": "Rating must be a number from 1 to 5."}, status=400)
            if rating < 1 or rating > 5:
                return Response({"detail": "Rating must be between 1 and 5."}, status=400)

        if role == Role.MEMBER:
            mp = getattr(user, "member_profile", None)
            if not mp:
                return Response({"detail": "Member profile not found."}, status=404)
            assignment = (
                TrainerAssignment.objects.select_related("trainer__user")
                .filter(member=mp, ended_at__isnull=True)
                .first()
            )
            if not assignment:
                return Response({"detail": "You do not have an assigned trainer yet."}, status=400)
            if rating is None:
                return Response({"detail": "Please choose a rating from 1 to 5 stars."}, status=400)
            try:
                existing_fb = (
                    TrainerFeedback.objects.filter(
                        trainer=assignment.trainer,
                        member=mp,
                        direction=TrainerFeedback.Direction.MEMBER_TO_TRAINER,
                    )
                    .order_by("-created_at")
                    .first()
                )
                is_update = existing_fb is not None
                if is_update:
                    existing_fb.rating = rating
                    existing_fb.comment = comment
                    existing_fb.save(update_fields=["rating", "comment"])
                    fb = existing_fb
                    status_code = 200
                else:
                    fb = TrainerFeedback.objects.create(
                        trainer=assignment.trainer,
                        member=mp,
                        author=user,
                        direction=TrainerFeedback.Direction.MEMBER_TO_TRAINER,
                        rating=rating,
                        comment=comment,
                    )
                    status_code = 201
            except Exception:
                return Response(
                    {"detail": "Feedback is temporarily unavailable until the latest database migration is applied."},
                    status=400,
                )
            try:
                snippet = comment[:120] + ("…" if len(comment) > 120 else "")
                verb = "Updated" if is_update else "New"
                coach_user = assignment.trainer.user
                coach_label = _name(coach_user)
                notify(
                    coach_user,
                    title=f"{verb} {rating}★ rating",
                    kind=Notification.Kind.TRAINER,
                    body=f'A member left a {rating}★ rating: "{snippet}"',
                    link="/trainer/profile",
                )
                User = get_user_model()
                owner_users = list(
                    User.objects.filter(role=Role.OWNER, is_active=True).exclude(pk=coach_user.pk)
                )
                if owner_users:
                    notify_many(
                        owner_users,
                        title=f"{verb} rating for {coach_label} ({rating}★)",
                        kind=Notification.Kind.TRAINER,
                        body=f'Anonymous {rating}★ review: "{snippet}"',
                        link="/trainers",
                    )
            except Exception:
                pass
            return Response(_serialize_feedback(fb), status=status_code)

        if role == Role.TRAINER:
            tp = getattr(user, "trainer_profile", None)
            if not tp:
                return Response({"detail": "Trainer profile not found."}, status=404)
            mid = data.get("member_id")
            try:
                member_id = int(mid)
            except (TypeError, ValueError):
                return Response({"detail": "Please select an assigned member."}, status=400)
            assignment = (
                TrainerAssignment.objects.select_related("member__user")
                .filter(trainer=tp, member_id=member_id, ended_at__isnull=True)
                .first()
            )
            if not assignment:
                return Response({"detail": "That member is not currently assigned to you."}, status=403)
            try:
                fb = TrainerFeedback.objects.create(
                    trainer=tp,
                    member=assignment.member,
                    author=user,
                    direction=TrainerFeedback.Direction.TRAINER_TO_MEMBER,
                    rating=rating,
                    comment=comment,
                )
            except Exception:
                return Response(
                    {"detail": "Feedback is temporarily unavailable until the latest database migration is applied."},
                    status=400,
                )
            try:
                snippet = comment[:120] + ("…" if len(comment) > 120 else "")
                notify(
                    assignment.member.user,
                    title=f"New feedback from {_name(user)}",
                    kind=Notification.Kind.TRAINER,
                    body=snippet,
                    link="/dashboard#membership",
                )
            except Exception:
                pass
            return Response(_serialize_feedback(fb), status=201)

        return Response({"detail": "Only members and assigned trainers can post feedback."}, status=403)


