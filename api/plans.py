"""Public read and Owner-only update endpoints for membership plan prices."""

from django.core.exceptions import ValidationError
from django.db import DatabaseError
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.finance.models import ServiceRate
from apps.finance.services import (
    ADDON_LABELS,
    PLAN_DAYS,
    get_addon_prices_centavos,
    get_addon_student_prices_centavos,
    get_gcash_qr_data,
    get_plan_prices_centavos,
    get_student_plan_prices_centavos,
    update_addon_prices,
    update_gcash_qr,
    update_plan_prices,
)

from .permissions import IsActiveOwner


def _serialize_service(s):
    return {
        "id": s.pk,
        "name": s.name,
        "category": s.category or "Coaching",
        "description": s.description or "",
        "price": s.price_centavos // 100,
        "price_centavos": s.price_centavos,
        "student_price": (s.student_price_centavos // 100) if s.student_price_centavos else None,
        "student_price_centavos": s.student_price_centavos or None,
        "is_active": bool(s.is_active),
    }


def _active_custom_services():
    try:
        return [_serialize_service(s) for s in ServiceRate.objects.filter(is_active=True)]
    except DatabaseError:
        return []


def _serialize_plans(prices_centavos, student_centavos=None, addon_centavos=None, student_addon_centavos=None):
    labels = {
        "daily": "Daily",
        "monthly": "Monthly",
        "quarterly": "Quarterly",
        "annual": "Annual",
    }
    student_map = student_centavos if student_centavos is not None else get_student_plan_prices_centavos()
    addon_map = addon_centavos if addon_centavos is not None else get_addon_prices_centavos()
    st_addon_map = student_addon_centavos if student_addon_centavos is not None else get_addon_student_prices_centavos()
    return {
        "plans": {
            key: {
                "label": labels[key],
                "days": PLAN_DAYS[key],
                "price": prices_centavos[key] // 100,
                "price_centavos": prices_centavos[key],
                "student_price": (student_map[key] // 100) if student_map.get(key) else None,
                "student_price_centavos": student_map.get(key) or None,
            }
            for key in ("daily", "monthly", "quarterly", "annual")
        },
        "addons": {
            key: {
                "label": ADDON_LABELS[key],
                "price": addon_map[key] // 100,
                "price_centavos": addon_map[key],
                "student_price": (st_addon_map[key] // 100) if st_addon_map.get(key) else None,
                "student_price_centavos": st_addon_map.get(key) or None,
            }
            for key in ("registration_fee", "coaching_session", "coaching_monthly", "boxing_session", "boxing_10", "treadmill_monthly")
        },
        "custom_addons": _active_custom_services(),
    }


class PublicPlanPricesView(APIView):
    """Read-only public endpoint returning live membership plan prices."""

    permission_classes = [AllowAny]

    def get(self, request):
        return Response(_serialize_plans(get_plan_prices_centavos()))


class StaffPlanPricesView(APIView):
    """Owner-only endpoint for updating membership plan prices."""

    permission_classes = [IsActiveOwner]

    def get(self, request):
        return Response(_serialize_plans(get_plan_prices_centavos()))

    def patch(self, request):
        body = request.data if isinstance(request.data, dict) else {}
        raw = body.get("plans") if "plans" in body else body
        raw_student = body.get("student_prices") if "student_prices" in body else None
        raw_addons = body.get("addons") if "addons" in body else None
        raw_st_addons = body.get("student_addons") if "student_addons" in body else None
        try:
            updated = update_plan_prices(raw, student_prices_pesos=raw_student, updated_by=request.user)
            updated_addons = (
                update_addon_prices(raw_addons, student_addons_pesos=raw_st_addons, updated_by=request.user)
                if raw_addons is not None else None
            )
        except ValidationError as exc:
            msg = exc.messages[0] if getattr(exc, "messages", None) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        return Response(_serialize_plans(updated, addon_centavos=updated_addons))


class PublicGcashQrView(APIView):
    """Authenticated read-only endpoint returning the active GCash QR image data URL (or '' for default)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        data = get_gcash_qr_data()
        return Response({"image_data": data, "is_custom": bool(data)})


class StaffGcashQrView(APIView):
    """Owner-only endpoint for reading, updating, or resetting the GCash QR photo."""

    permission_classes = [IsActiveOwner]

    def get(self, request):
        data = get_gcash_qr_data()
        return Response({"image_data": data, "is_custom": bool(data)})

    def patch(self, request):
        raw = request.data.get("image_data") if isinstance(request.data, dict) else ""
        if not raw or not str(raw).strip():
            return Response({"detail": "Please choose a QR image to upload."}, status=status.HTTP_400_BAD_REQUEST)
        try:
            saved = update_gcash_qr(raw, updated_by=request.user)
        except ValidationError as exc:
            msg = exc.messages[0] if getattr(exc, "messages", None) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        return Response({"image_data": saved, "is_custom": bool(saved)})

    def delete(self, request):
        update_gcash_qr("", updated_by=request.user)
        return Response({"image_data": "", "is_custom": False})


def _parse_pesos(raw_val, *, required=True, label="price"):
    if raw_val in (None, ""):
        if required:
            raise ValidationError(f"Enter a whole peso {label}.")
        return None
    try:
        pesos = int(raw_val)
    except (TypeError, ValueError) as exc:
        raise ValidationError(f"Enter a whole peso {label}.") from exc
    if pesos < 1 or pesos > 500_000:
        raise ValidationError(f"{label.capitalize()} must be between 1 and 500,000 pesos.")
    return pesos * 100


class StaffServiceRateListCreateView(APIView):
    """GET list of custom services (staff/owner); POST create a new custom service (Owner only)."""

    permission_classes = [IsAuthenticated]

    def get(self, request):
        if not getattr(request.user, "is_active", False):
            return Response({"detail": "Account is inactive."}, status=status.HTTP_403_FORBIDDEN)
        include_archived = str(request.query_params.get("include_archived") or "").lower() in ("1", "true", "yes")
        try:
            qs = ServiceRate.objects.all() if include_archived else ServiceRate.objects.filter(is_active=True)
            return Response({"items": [_serialize_service(s) for s in qs]})
        except DatabaseError:
            return Response({"items": []})

    def post(self, request):
        if not IsActiveOwner().has_permission(request, self):
            return Response({"detail": "Owner access required."}, status=status.HTTP_403_FORBIDDEN)
        data = request.data if isinstance(request.data, dict) else {}
        name = str(data.get("name") or "").strip()
        if not name:
            return Response({"detail": "Enter a service or add-on name."}, status=status.HTTP_400_BAD_REQUEST)
        category = str(data.get("category") or "Coaching").strip()[:40] or "Coaching"
        description = str(data.get("description") or "").strip()[:160]
        try:
            price_c = _parse_pesos(data.get("price"), required=True, label="price")
            st_price_c = _parse_pesos(data.get("student_price"), required=False, label="student price")
        except ValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)
        try:
            svc = ServiceRate.objects.create(
                name=name[:80],
                category=category,
                description=description,
                price_centavos=price_c,
                student_price_centavos=st_price_c,
                created_by=request.user,
            )
        except DatabaseError:
            return Response(
                {"detail": "ServiceRate table is not in the database yet. Run 'python manage.py migrate' first."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return Response(_serialize_service(svc), status=status.HTTP_201_CREATED)


class StaffServiceRateDetailView(APIView):
    """PATCH /api/staff/services/<pk>/ — Owner-only update."""

    permission_classes = [IsActiveOwner]

    def patch(self, request, pk):
        svc = ServiceRate.objects.filter(pk=pk).first()
        if svc is None:
            return Response({"detail": "Service not found."}, status=status.HTTP_404_NOT_FOUND)
        data = request.data if isinstance(request.data, dict) else {}
        if "name" in data:
            name = str(data.get("name") or "").strip()
            if not name:
                return Response({"detail": "Service name cannot be empty."}, status=status.HTTP_400_BAD_REQUEST)
            svc.name = name[:80]
        if "category" in data:
            svc.category = (str(data.get("category") or "Coaching").strip()[:40] or "Coaching")
        if "description" in data:
            svc.description = str(data.get("description") or "").strip()[:160]
        try:
            if "price" in data:
                svc.price_centavos = _parse_pesos(data.get("price"), required=True, label="price")
            if "student_price" in data:
                svc.student_price_centavos = _parse_pesos(data.get("student_price"), required=False, label="student price")
        except ValidationError as exc:
            return Response({"detail": " ".join(exc.messages)}, status=status.HTTP_400_BAD_REQUEST)
        svc.save()
        return Response(_serialize_service(svc))


class StaffServiceRateArchiveView(APIView):
    """POST /api/staff/services/<pk>/archive/ — Owner-only archive/restore (never deletes)."""

    permission_classes = [IsActiveOwner]

    def post(self, request, pk):
        svc = ServiceRate.objects.filter(pk=pk).first()
        if svc is None:
            return Response({"detail": "Service not found."}, status=status.HTTP_404_NOT_FOUND)
        restore = bool(request.data.get("restore", False)) if isinstance(request.data, dict) else False
        svc.is_active = restore
        svc.save(update_fields=["is_active", "updated_at"])
        return Response(_serialize_service(svc))
