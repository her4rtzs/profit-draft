"""Read-only serializers for the member web portal.

These expose membership data for reads only; writes are out of scope. No
business logic lives here — services/models own that.
"""

from rest_framework import serializers

from apps.membership.models import Attendance, MemberProfile
from apps.finance.models import ManualPayment


class MemberProfileSerializer(serializers.ModelSerializer):
    """Read-only view of a member's own profile."""

    class Meta:
        model = MemberProfile
        fields = ["id", "membership_status", "date_joined", "expiry_date"]
        read_only_fields = fields


class AttendanceSerializer(serializers.ModelSerializer):
    """Read-only view of a single attendance (check-in) record."""

    class Meta:
        model = Attendance
        fields = ["id", "check_in_at", "check_in_date"]
        read_only_fields = fields


# --- Phase 1: staff member management and check-in --------------------------

PLAN_CHOICES = [
    "daily", "monthly", "quarterly", "annual", "other",
    "registration_fee", "coaching_session", "coaching_monthly",
    "boxing_session", "boxing_10", "treadmill_monthly",
]


class StaffMemberSerializer(serializers.ModelSerializer):
    """Staff view of a member: identity, contact, and membership state."""

    name = serializers.SerializerMethodField()
    email = serializers.EmailField(source="user.email", read_only=True)
    is_active = serializers.BooleanField(source="user.is_active", read_only=True)
    photo = serializers.SerializerMethodField()
    trainer = serializers.SerializerMethodField()
    plan = serializers.SerializerMethodField()
    registration_fee_paid = serializers.SerializerMethodField()

    class Meta:
        model = MemberProfile
        fields = [
            "id",
            "name",
            "email",
            "is_active",
            "photo",
            "phone",
            "address",
            "membership_status",
            "plan",
            "date_joined",
            "expiry_date",
            "trainer",
            "registration_fee_paid",
        ]
        read_only_fields = ["is_active", "photo", "membership_status", "plan", "date_joined", "expiry_date", "trainer", "registration_fee_paid"]

    def get_registration_fee_paid(self, obj):
        from apps.billing.services import has_paid_registration_fee

        return has_paid_registration_fee(obj)

    def get_name(self, obj):
        return obj.user.get_full_name() or obj.user.username

    def get_photo(self, obj):
        return (obj.photo_data or getattr(obj.user, "avatar_data", "") or "").strip()

    def get_plan(self, obj):
        """Return the member's latest plan from manual payments or subscriptions."""
        if hasattr(obj, "_prefetched_manual_payments"):
            mp = obj._prefetched_manual_payments[0] if obj._prefetched_manual_payments else None
            latest_manual = {"plan": mp.plan, "created_at": mp.created_at} if mp else None
        else:
            latest_manual = (
                obj.manual_payments.exclude(plan="")
                .order_by("-created_at", "-id")
                .values("plan", "created_at")
                .first()
            )
        if hasattr(obj, "_prefetched_subscriptions"):
            sub = obj._prefetched_subscriptions[0] if obj._prefetched_subscriptions else None
            latest_sub = {"plan": sub.plan, "created_at": sub.created_at} if sub else None
        else:
            latest_sub = (
                obj.subscriptions.exclude(plan="")
                .order_by("-created_at", "-id")
                .values("plan", "created_at")
                .first()
            )
        if latest_manual and latest_sub:
            return latest_manual["plan"] if latest_manual["created_at"] >= latest_sub["created_at"] else latest_sub["plan"]
        if latest_manual:
            return latest_manual["plan"]
        if latest_sub:
            return latest_sub["plan"]
        return ""

    def get_trainer(self, obj):
        if hasattr(obj, "_active_assignments"):
            current = obj._active_assignments[0] if obj._active_assignments else None
        else:
            from apps.trainers.services import current_assignment
            current = current_assignment(obj)
        if current is None:
            return None
        return {"id": current.trainer_id, "name": current.trainer.user.get_full_name() or current.trainer.user.username}


class StaffMemberCreateSerializer(serializers.Serializer):
    """Input for creating a member. ``plan`` is optional; without it the member
    is created as PENDING until a renewal is recorded."""

    name = serializers.CharField(max_length=120)
    email = serializers.EmailField(max_length=254)
    password = serializers.CharField(write_only=True, min_length=8, max_length=128)
    phone = serializers.CharField(max_length=30, required=False, allow_blank=True)
    address = serializers.CharField(max_length=255, required=False, allow_blank=True)
    plan = serializers.ChoiceField(choices=PLAN_CHOICES, required=False)
    start_date = serializers.DateField(required=False)
    confirm_duplicate_phone = serializers.BooleanField(required=False, default=False)

    def validate_name(self, value):
        from django.core.exceptions import ValidationError as DjangoValidationError
        from apps.membership.services import validate_full_name

        try:
            validate_full_name(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.messages[0])
        return value.strip()

    def validate_phone(self, value):
        from django.core.exceptions import ValidationError as DjangoValidationError
        from apps.membership.services import validate_phone_digits

        try:
            return validate_phone_digits(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.messages[0])


class StaffMemberUpdateSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=120, required=False)
    phone = serializers.CharField(max_length=30, required=False, allow_blank=True)
    address = serializers.CharField(max_length=255, required=False, allow_blank=True)

    def validate_name(self, value):
        from django.core.exceptions import ValidationError as DjangoValidationError
        from apps.membership.services import validate_full_name

        try:
            validate_full_name(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.messages[0])
        return value.strip()

    def validate_phone(self, value):
        from django.core.exceptions import ValidationError as DjangoValidationError
        from apps.membership.services import validate_phone_digits

        try:
            return validate_phone_digits(value)
        except DjangoValidationError as exc:
            raise serializers.ValidationError(exc.messages[0])


class RenewSerializer(serializers.Serializer):
    plan = serializers.ChoiceField(choices=PLAN_CHOICES)
    start_date = serializers.DateField(required=False)


class CheckInSerializer(serializers.Serializer):
    member_id = serializers.IntegerField()


class StaffAttendanceSerializer(serializers.ModelSerializer):
    """One check-in row for the front-desk list."""

    member_id = serializers.IntegerField(source="member.id", read_only=True)
    name = serializers.SerializerMethodField()

    class Meta:
        model = Attendance
        fields = ["id", "member_id", "name", "check_in_at", "check_in_date"]
        read_only_fields = fields

    def get_name(self, obj):
        user = obj.member.user
        return user.get_full_name() or user.username


# --- Phase 2: desk payments and reports ---------------------------------------

class ManualPaymentSerializer(serializers.ModelSerializer):
    """One desk payment, as shown in the payments list."""

    ref = serializers.SerializerMethodField()
    member_id = serializers.IntegerField(source="member.id", read_only=True)
    name = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()
    void_reason = serializers.SerializerMethodField()
    voided_at = serializers.SerializerMethodField()

    class Meta:
        model = ManualPayment
        fields = [
            "id", "ref", "member_id", "name", "plan", "method",
            "amount_centavos", "paid_on", "status", "void_reason", "voided_at",
            "created_at",
        ]
        read_only_fields = fields

    def get_ref(self, obj):
        return f"P-{obj.pk:05d}"

    def get_name(self, obj):
        user = obj.member.user
        return user.get_full_name() or user.username

    def get_status(self, obj):
        from apps.finance.services import has_manual_payment_void_columns

        return obj.status if has_manual_payment_void_columns() else ManualPayment.Status.PAID

    def get_void_reason(self, obj):
        from apps.finance.services import has_manual_payment_void_columns

        return obj.void_reason if has_manual_payment_void_columns() else ""

    def get_voided_at(self, obj):
        from apps.finance.services import has_manual_payment_void_columns

        if not has_manual_payment_void_columns() or not obj.voided_at:
            return None
        return obj.voided_at.isoformat()


class RecordPaymentSerializer(serializers.Serializer):
    member_id = serializers.IntegerField()
    plan = serializers.ChoiceField(choices=PLAN_CHOICES)
    method = serializers.ChoiceField(choices=ManualPayment.Method.values)
    paid_on = serializers.DateField(required=False)
    reference_number = serializers.CharField(max_length=64, required=False, allow_blank=True)
    is_student = serializers.BooleanField(required=False, default=False)

    def validate(self, attrs):
        if (
            attrs.get("method") == ManualPayment.Method.GCASH
            and not str(attrs.get("reference_number") or "").strip()
        ):
            raise serializers.ValidationError(
                {"reference_number": "A GCash reference number is required."}
            )
        return attrs


class VoidPaymentSerializer(serializers.Serializer):
    """Owner-only void payload. Old payment rows are never edited or deleted."""

    reason = serializers.CharField(max_length=300, allow_blank=False, trim_whitespace=True)

