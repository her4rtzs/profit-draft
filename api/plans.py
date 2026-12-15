"""Public read and Owner-only update endpoints for membership plan prices."""

from django.core.exceptions import ValidationError
from rest_framework import status
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.finance.services import (
    PLAN_DAYS,
    get_gcash_qr_data,
    get_plan_prices_centavos,
    get_student_plan_prices_centavos,
    update_gcash_qr,
    update_plan_prices,
)

from .permissions import IsActiveOwner


def _serialize_plans(prices_centavos, student_centavos=None):
    labels = {
        "daily": "Daily",
        "monthly": "Monthly",
        "quarterly": "Quarterly",
        "annual": "Annual",
    }
    student_map = student_centavos if student_centavos is not None else get_student_plan_prices_centavos()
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
        }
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
        try:
            updated = update_plan_prices(raw, student_prices_pesos=raw_student, updated_by=request.user)
        except ValidationError as exc:
            msg = exc.messages[0] if getattr(exc, "messages", None) else str(exc)
            return Response({"detail": msg}, status=status.HTTP_400_BAD_REQUEST)
        return Response(_serialize_plans(updated))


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
