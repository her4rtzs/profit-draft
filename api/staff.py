"""Staff endpoints for Phase 1: member management and front-desk check-in.

Mounted at /api/staff/. Who may call what comes from the shared RBAC policy in
apps/accounts/permissions.py, through the DRF adapters. This module adds no
capabilities. Business rules live in apps/membership/services.py.
"""

from datetime import date, datetime, time, timedelta

from django.core.exceptions import ValidationError as DjangoValidationError
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Prefetch, Q, Sum
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.adapters import CanManageEnrollment, CanViewAttendance, CanViewFinancials
from apps.membership.models import Attendance, MemberProfile
from apps.billing.models import Payment, PaymentClaim, Subscription
from apps.finance.models import ManualPayment
from apps.trainers.models import TrainerAssignment
from apps.trainers.services import defer_missing_trainer_fields
from apps.finance.services import (
    ADDON_PRICE_CENTAVOS,
    has_manual_payment_void_columns,
    manual_payments_qs,
    monthly_summary,
    record_addon_payment,
    record_desk_payment,
    revenue_analytics,
    void_desk_payment,
)
from apps.membership.services import (
    check_in_member,
    create_member,
    renew_member,
    update_member_profile,
)

from .permissions import IsActiveOwner
from .serializers import (
    CheckInSerializer,
    RenewSerializer,
    ManualPaymentSerializer,
    RecordPaymentSerializer,
    StaffAttendanceSerializer,
    StaffMemberCreateSerializer,
    StaffMemberSerializer,
    StaffMemberUpdateSerializer,
    VoidPaymentSerializer,
)


def _bad_request(exc):
    """Map a service-level rule failure to a 400 with a readable ``detail``."""
    return Response(
        {"detail": " ".join(exc.messages)},
        status=status.HTTP_400_BAD_REQUEST,
    )


class StaffMemberViewSet(viewsets.ModelViewSet):
    """Owner and Cashier manage members. Trainers may read a member's detail."""

    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_permissions(self):
        if self.action in ("deactivate", "reactivate"):
            return [IsActiveOwner()]
        if self.action == "retrieve":
            return [CanViewAttendance()]
        return [CanManageEnrollment()]

    def get_serializer_class(self):
        if self.action == "create":
            return StaffMemberCreateSerializer
        if self.action in ("update", "partial_update"):
            return StaffMemberUpdateSerializer
        return StaffMemberSerializer

    def get_queryset(self):
        queryset = (
            MemberProfile.objects.select_related("user")
            .prefetch_related(
                Prefetch(
                    "trainer_assignments",
                    queryset=defer_missing_trainer_fields(
                        TrainerAssignment.objects.filter(ended_at__isnull=True).select_related("trainer__user"),
                        prefix="trainer__",
                    ),
                    to_attr="_active_assignments",
                ),
                Prefetch(
                    "manual_payments",
                    queryset=manual_payments_qs(active_only=True).exclude(plan="").order_by("-created_at", "-id"),
                    to_attr="_prefetched_manual_payments",
                ),
                Prefetch(
                    "subscriptions",
                    queryset=Subscription.objects.exclude(plan="").order_by("-created_at", "-id"),
                    to_attr="_prefetched_subscriptions",
                ),
            )
            .order_by("user__username")
        )
        query = (self.request.query_params.get("q") or "").strip()
        if query:
            queryset = queryset.filter(
                Q(user__username__icontains=query)
                | Q(user__first_name__icontains=query)
                | Q(user__last_name__icontains=query)
                | Q(phone__icontains=query)
            )
        return queryset

    def create(self, request, *args, **kwargs):
        from apps.membership.services import DuplicatePhoneError

        serializer = StaffMemberCreateSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            with transaction.atomic():
                profile = create_member(
                    name=data["name"],
                    email=data["email"],
                    password=data["password"],
                    phone=data.get("phone", ""),
                    address=data.get("address", ""),
                    confirm_duplicate_phone=bool(data.get("confirm_duplicate_phone", False)),
                )
                if data.get("plan"):
                    renew_member(
                        profile,
                        data["plan"],
                        created_by=request.user,
                        start_date=data.get("start_date"),
                    )
        except DuplicatePhoneError as exc:
            return Response(
                {
                    "code": "duplicate_phone",
                    "detail": exc.messages[0],
                    "matches": exc.matches,
                },
                status=status.HTTP_409_CONFLICT,
            )
        except DjangoValidationError as exc:
            return _bad_request(exc)
        profile.refresh_from_db()
        return Response(StaffMemberSerializer(profile).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        profile = self.get_object()
        raw_email = request.data.get("email") if hasattr(request.data, "get") else None
        if raw_email is not None and str(raw_email).strip().lower() != (profile.user.email or "").strip().lower():
            return Response(
                {"detail": "Staff cannot change a member's email address."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        serializer = StaffMemberUpdateSerializer(data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        update_member_profile(
            profile,
            name=data.get("name"),
            phone=data.get("phone"),
            address=data.get("address"),
        )
        return Response(StaffMemberSerializer(profile).data)

    @action(detail=True, methods=["post"], url_path="renew")
    def renew(self, request, pk=None):
        profile = self.get_object()
        serializer = RenewSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        try:
            renew_member(
                profile,
                data["plan"],
                created_by=request.user,
                start_date=data.get("start_date"),
            )
        except DjangoValidationError as exc:
            return _bad_request(exc)
        profile.refresh_from_db()
        return Response(StaffMemberSerializer(profile).data)

    @action(
        detail=True,
        methods=["post"],
        url_path="deactivate",
        permission_classes=[IsActiveOwner],
    )
    def deactivate(self, request, pk=None):
        """POST /api/staff/members/<id>/deactivate/ — Owner only. Soft-deactivates login (never deletes)."""
        profile = self.get_object()
        if profile.user.is_active:
            profile.user.is_active = False
            profile.user.save(update_fields=["is_active"])
        return Response(StaffMemberSerializer(profile).data)

    @action(
        detail=True,
        methods=["post"],
        url_path="reactivate",
        permission_classes=[IsActiveOwner],
    )
    def reactivate(self, request, pk=None):
        """POST /api/staff/members/<id>/reactivate/ — Owner only. Re-enables login for a deactivated member."""
        profile = self.get_object()
        if not profile.user.is_active:
            profile.user.is_active = True
            profile.user.save(update_fields=["is_active"])
        return Response(StaffMemberSerializer(profile).data)


class StaffCheckInView(APIView):
    """POST /api/staff/attendance/check-in/ with {"member_id": n}."""

    permission_classes = [CanViewAttendance]

    def post(self, request):
        serializer = CheckInSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        profile = (
            MemberProfile.objects.select_related("user")
            .filter(pk=serializer.validated_data["member_id"])
            .first()
        )
        if profile is None:
            return Response({"detail": "Member not found."}, status=status.HTTP_404_NOT_FOUND)
        try:
            record = check_in_member(profile, recorded_by=request.user)
        except DjangoValidationError as exc:
            return _bad_request(exc)
        return Response(StaffAttendanceSerializer(record).data)


class StaffAttendanceView(APIView):
    """GET /api/staff/attendance/?date=YYYY-MM-DD (defaults to today)."""

    permission_classes = [CanViewAttendance]

    def get(self, request):
        raw = request.query_params.get("date")
        try:
            day = date.fromisoformat(raw) if raw else timezone.localdate()
        except ValueError:
            return Response(
                {"detail": "date must be YYYY-MM-DD."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        rows = (
            Attendance.objects.select_related("member__user")
            .filter(check_in_date=day)
            .order_by("check_in_at")
        )
        return Response(StaffAttendanceSerializer(rows, many=True).data)


def _combined_payment_rows(*, member_id=None, limit=200, include_meta=False):
    """Return merged desk + paid online payments sorted newest-first."""
    rows = manual_payments_qs(
        ManualPayment.objects.select_related("member__user", "recorded_by")
    ).order_by("-created_at", "-id")
    if member_id is not None:
        rows = rows.filter(member_id=int(member_id))
    desk_qs = list(rows[:limit])
    data = []
    if include_meta:
        for mp, serialized in zip(desk_qs, ManualPaymentSerializer(desk_qs, many=True).data):
            rec_by = mp.recorded_by
            rec_name = (rec_by.get_full_name() or rec_by.username) if rec_by else "Front desk"
            data.append({
                **serialized,
                "member_code": f"M{202600 + mp.member_id}",
                "desk": True,
                "recorded_by": rec_name,
            })
    else:
        data = list(ManualPaymentSerializer(desk_qs, many=True).data)

    online = Payment.objects.filter(status=Payment.Status.PAID).select_related("subscription__member__user")
    if member_id is not None:
        online = online.filter(subscription__member_id=int(member_id))
    for p in online.order_by("-created_at", "-id")[:limit]:
        member = p.subscription.member
        user = member.user
        row = {
            "id": f"online-{p.pk}",
            "ref": f"O-{p.pk:05d}",
            "member_id": member.pk,
            "name": user.get_full_name() or user.username,
            "plan": p.subscription.plan or "monthly",
            "method": "ONLINE",
            "amount_centavos": p.amount_centavos,
            "paid_on": timezone.localdate(p.created_at).isoformat(),
            "created_at": p.created_at.isoformat(),
        }
        if include_meta:
            row["member_code"] = f"M{202600 + member.pk}"
            row["desk"] = False
            row["recorded_by"] = "paymongo"
        data.append(row)
    data.sort(key=lambda r: str(r["created_at"]), reverse=True)
    return data[:limit]


class StaffPaymentView(APIView):
    """GET lists desk payments (optional ?member=<id>). POST records one and renews."""

    permission_classes = [CanManageEnrollment]

    def get(self, request):
        member_id = request.query_params.get("member")
        if member_id:
            if not member_id.isdigit():
                return Response({"detail": "member must be a number."}, status=status.HTTP_400_BAD_REQUEST)
            member_id = int(member_id)
        else:
            member_id = None
        return Response(_combined_payment_rows(member_id=member_id, limit=200, include_meta=False))

    def post(self, request):
        serializer = RecordPaymentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        data = serializer.validated_data
        profile = MemberProfile.objects.select_related("user").filter(pk=data["member_id"]).first()
        if profile is None:
            return Response({"detail": "Member not found."}, status=status.HTTP_404_NOT_FOUND)
        try:
            if data["plan"] in ADDON_PRICE_CENTAVOS:
                payment = record_addon_payment(
                    member=profile,
                    item=data["plan"],
                    method=data["method"],
                    recorded_by=request.user,
                    paid_on=data.get("paid_on"),
                    reference_number=data.get("reference_number"),
                    is_student=bool(data.get("is_student", False)),
                )
            else:
                payment = record_desk_payment(
                    member=profile,
                    plan=data["plan"],
                    method=data["method"],
                    recorded_by=request.user,
                    paid_on=data.get("paid_on"),
                    reference_number=data.get("reference_number"),
                    is_student=bool(data.get("is_student", False)),
                )
        except DjangoValidationError as exc:
            return _bad_request(exc)
        profile.refresh_from_db()
        return Response(
            {
                "payment": ManualPaymentSerializer(payment).data,
                "member": StaffMemberSerializer(profile).data,
            },
            status=status.HTTP_201_CREATED,
        )


class StaffPaymentDetailView(APIView):
    """GET /api/staff/payments/<id>/ — Owner only. Desk payment rows are never edited or deleted; use POST .../void/."""

    permission_classes = [CanViewFinancials]

    def get(self, request, pk):
        related = ("member__user", "recorded_by", "voided_by") if has_manual_payment_void_columns() else ("member__user", "recorded_by")
        payment = manual_payments_qs(ManualPayment.objects.select_related(*related)).filter(pk=pk).first()
        if payment is None:
            return Response({"detail": "Payment not found."}, status=status.HTTP_404_NOT_FOUND)
        return Response(ManualPaymentSerializer(payment).data)


class StaffPaymentVoidView(APIView):
    """POST /api/staff/payments/<id>/void/ — Owner only. Marks a desk payment voided with a reason (never deleted)."""

    permission_classes = [CanViewFinancials]

    def post(self, request, pk):
        if not has_manual_payment_void_columns():
            return Response(
                {"detail": "Voiding payments requires applying the latest database migration first."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        payment = ManualPayment.objects.select_related("member__user", "recorded_by", "voided_by").filter(pk=pk).first()
        if payment is None:
            return Response({"detail": "Payment not found."}, status=status.HTTP_404_NOT_FOUND)
        serializer = VoidPaymentSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            voided = void_desk_payment(
                payment=payment,
                voided_by=request.user,
                reason=serializer.validated_data["reason"],
            )
        except (ValueError, DjangoValidationError) as exc:
            detail = exc.messages[0] if isinstance(exc, DjangoValidationError) and exc.messages else str(exc)
            return Response({"detail": detail}, status=status.HTTP_400_BAD_REQUEST)
        return Response(ManualPaymentSerializer(voided).data)


class StaffSummaryView(APIView):
    """GET /api/staff/reports/summary/?year=&month= — Owner only."""

    permission_classes = [CanViewFinancials]

    def get(self, request):
        today = timezone.localdate()
        try:
            year = int(request.query_params.get("year", today.year))
            month = int(request.query_params.get("month", today.month))
        except ValueError:
            return Response({"detail": "year and month must be numbers."}, status=status.HTTP_400_BAD_REQUEST)
        if not 1 <= month <= 12:
            return Response({"detail": "month must be 1 to 12."}, status=status.HTTP_400_BAD_REQUEST)
        return Response(monthly_summary(year, month))


class StaffRevenueAnalyticsView(APIView):
    """GET /api/staff/reports/revenue/?period=&year=&date=&offset= — Revenue analytics."""

    permission_classes = [CanViewFinancials]

    def get(self, request):
        period = request.query_params.get("period", "month")
        year = request.query_params.get("year")
        date_str = request.query_params.get("date")
        offset = request.query_params.get("offset", 0)
        data = revenue_analytics(period=period, year=year, anchor_date=date_str, offset=offset)
        return Response(data)


class StaffCashierOverviewView(APIView):
    """GET /api/staff/cashier/overview/ — shift metrics & recent transactions for Cashier & Owner."""

    permission_classes = [CanManageEnrollment]

    def get(self, request):
        today = timezone.localdate()
        due_cutoff = today + timedelta(days=7)
        day_start = timezone.make_aware(datetime.combine(today, time.min), timezone.get_current_timezone())
        day_end = day_start + timedelta(days=1)

        desk_today = manual_payments_qs(active_only=True).filter(paid_on=today)
        online_today = Payment.objects.filter(
            status=Payment.Status.PAID,
            created_at__gte=day_start,
            created_at__lt=day_end,
        )

        by_method = {"CASH": 0, "GCASH": 0, "ONLINE": 0}
        for row in desk_today.values("method").annotate(total=Sum("amount_centavos")):
            by_method[row["method"]] = row["total"] or 0
        online_total = online_today.aggregate(t=Sum("amount_centavos"))["t"] or 0
        by_method["ONLINE"] = online_total
        claims_today = PaymentClaim.objects.filter(
            status=PaymentClaim.Status.APPROVED, reviewed_at__date=today
        )
        claim_total = claims_today.aggregate(t=Sum("amount_centavos"))["t"] or 0
        by_method["GCASH"] += claim_total

        collected_today = sum(by_method.values())
        payments_today_count = desk_today.count() + online_today.count() + claims_today.count()
        checkins_today_count = Attendance.objects.filter(check_in_date=today).count()
        renewals_due_count = MemberProfile.objects.filter(
            expiry_date__isnull=False,
            expiry_date__lte=due_cutoff,
        ).count()

        user = request.user
        return Response({
            "cashier": {
                "id": user.pk,
                "name": user.get_full_name() or user.username,
                "email": user.email,
                "role": user.role,
            },
            "today": today.isoformat(),
            "collected_today_centavos": collected_today,
            "payments_today_count": payments_today_count,
            "by_method_centavos": by_method,
            "checkins_today_count": checkins_today_count,
            "renewals_due_count": renewals_due_count,
            "recent_payments": _combined_payment_rows(limit=50, include_meta=True),
        })


