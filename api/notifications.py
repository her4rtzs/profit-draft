"""Notification endpoints for the signed-in user (staff and members alike)."""

from django.conf import settings
from django.db import DatabaseError
from rest_framework import serializers
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.notifications.models import Notification, PushSubscription
from apps.notifications.push import is_push_configured, normalize_push_language, send_test_push_to_user
from apps.notifications.services import (
    clear_notifications,
    delete_notification,
    mark_all_read,
    mark_read,
    remove_user_push_subscription,
    sync_user_push_language,
    unread_count,
)

from .permissions import IsActivePortalUser, MemberAccess


class NotificationSerializer(serializers.ModelSerializer):
    time = serializers.DateTimeField(source="created_at", read_only=True)
    created_at = serializers.DateTimeField(read_only=True)
    read_at = serializers.DateTimeField(read_only=True)
    read = serializers.SerializerMethodField()

    class Meta:
        model = Notification
        fields = ["id", "kind", "title", "body", "link", "time", "created_at", "read", "read_at"]
        read_only_fields = fields

    def get_read(self, obj):
        return obj.read_at is not None


def build_notification_payload(user, *, limit=30, kind="", unread_only=False):
    all_qs = Notification.objects.filter(recipient=user)
    all_rows = list(all_qs)
    unread_total = sum(1 for n in all_rows if n.read_at is None)
    trainer_count = sum(1 for n in all_rows if n.kind == Notification.Kind.TRAINER)
    ann_count = sum(1 for n in all_rows if n.kind == Notification.Kind.ANNOUNCEMENT)
    membership_count = sum(1 for n in all_rows if n.kind == Notification.Kind.MEMBERSHIP)
    payment_count = sum(1 for n in all_rows if n.kind == Notification.Kind.PAYMENT)
    general_count = sum(1 for n in all_rows if n.kind == Notification.Kind.GENERAL)

    filtered = all_qs
    if kind:
        filtered = filtered.filter(kind__iexact=kind)
    if unread_only:
        filtered = filtered.filter(read_at__isnull=True)
    rows = filtered[:limit]

    return {
        "unread": unread_total,
        "total": len(all_rows),
        "stats": {
            "total": len(all_rows),
            "unread": unread_total,
            "trainer": trainer_count,
            "announcement": ann_count,
            "membership": membership_count,
            "payment": payment_count,
            "general": general_count,
        },
        "items": NotificationSerializer(rows, many=True).data,
    }


class NotificationListView(APIView):
    """GET /api/notifications/?limit=30 -> {"unread": n, "total": t, "stats": {...}, "items": [...]}"""

    permission_classes = [IsAuthenticated, MemberAccess]

    def get(self, request):
        try:
            limit = min(max(int(request.query_params.get("limit", 30)), 1), 100)
        except ValueError:
            limit = 30
        kind = str(request.query_params.get("kind") or "").strip()
        unread_only = str(request.query_params.get("unread") or "").strip().lower() in ("1", "true", "yes")
        return Response(
            build_notification_payload(
                request.user,
                limit=limit,
                kind=kind,
                unread_only=unread_only,
            )
        )


class NotificationReadView(APIView):
    """POST /api/notifications/<id>/read/"""

    permission_classes = [IsAuthenticated, MemberAccess]

    def post(self, request, pk):
        try:
            note = mark_read(request.user, pk)
        except LookupError:
            return Response({"detail": "Notification not found."}, status=404)
        return Response({
            "id": note.pk,
            "read": True,
            "read_at": note.read_at.isoformat() if note.read_at else None,
            "unread": unread_count(request.user),
        })


class NotificationReadAllView(APIView):
    """POST /api/notifications/read-all/"""

    permission_classes = [IsAuthenticated, MemberAccess]

    def post(self, request):
        mark_all_read(request.user)
        return Response({"unread": 0})


class NotificationDeleteView(APIView):
    """DELETE /api/notifications/<id>/"""

    permission_classes = [IsAuthenticated, MemberAccess]

    def delete(self, request, pk):
        try:
            delete_notification(request.user, pk)
        except LookupError:
            return Response({"detail": "Notification not found."}, status=404)
        return Response({"deleted": pk, "unread": unread_count(request.user)})


class NotificationClearView(APIView):
    """POST /api/notifications/clear/"""

    permission_classes = [IsAuthenticated, MemberAccess]

    def post(self, request):
        read_only = bool(request.data.get("read_only", False))
        cleared = clear_notifications(request.user, read_only=read_only)
        return Response({"cleared": cleared, "unread": unread_count(request.user)})


class PushConfigView(APIView):
    """GET /api/push/config/ -> public VAPID key and subscription/language state for the signed-in user."""

    permission_classes = [IsActivePortalUser]

    def get(self, request):
        endpoint = str(request.query_params.get("endpoint") or "").strip()
        try:
            qs = PushSubscription.objects.filter(user=request.user)
            subscribed = qs.filter(endpoint=endpoint).exists() if endpoint else qs.exists()
        except DatabaseError:
            subscribed = False
        user_ob = getattr(request.user, "onboarding_data", None) or {}
        language = normalize_push_language(user_ob.get("language"))
        return Response({
            "enabled": is_push_configured(),
            "public_key": getattr(settings, "VAPID_PUBLIC_KEY", "") if is_push_configured() else "",
            "subscribed": subscribed,
            "language": language,
        })


class PushSubscribeView(APIView):
    """POST /api/push/subscribe/ -> store or update one device PushSubscription for request.user."""

    permission_classes = [IsActivePortalUser]

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        sub = data.get("subscription") if isinstance(data.get("subscription"), dict) else data
        endpoint = str(sub.get("endpoint") or "").strip()
        keys = sub.get("keys") if isinstance(sub.get("keys"), dict) else {}
        p256dh = str(keys.get("p256dh") or "").strip()
        auth = str(keys.get("auth") or "").strip()

        if not endpoint.startswith("https://") or len(endpoint) > 1000:
            return Response({"detail": "A valid HTTPS push endpoint is required."}, status=400)
        if not p256dh or len(p256dh) > 512 or not auth or len(auth) > 512:
            return Response({"detail": "Push encryption keys are required."}, status=400)

        user_ob = getattr(request.user, "onboarding_data", None) or {}
        raw_lang = data.get("language") or user_ob.get("language") or "en"
        lang = sync_user_push_language(request.user, raw_lang)
        ua = str(request.META.get("HTTP_USER_AGENT") or "")[:255]

        PushSubscription.objects.update_or_create(
            endpoint=endpoint,
            defaults={
                "user": request.user,
                "p256dh": p256dh,
                "auth": auth,
                "language": lang,
                "user_agent": ua,
            },
        )
        return Response({"status": "subscribed", "language": lang}, status=201)


class PushUnsubscribeView(APIView):
    """POST /api/push/unsubscribe/ -> remove this user's push subscription(s)."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        endpoint = str(data.get("endpoint") or "").strip()
        removed = remove_user_push_subscription(request.user, endpoint=endpoint)
        return Response({"status": "unsubscribed", "removed": removed})


class PushPreferenceView(APIView):
    """POST /api/push/preference/ -> save notification language ("en" | "tl") across user's devices."""

    permission_classes = [IsActivePortalUser]

    def post(self, request):
        data = request.data if isinstance(request.data, dict) else {}
        lang = sync_user_push_language(request.user, data.get("language"))
        return Response({"language": lang})


class PushTestView(APIView):
    """POST /api/push/test/ -> deliver an instant (or short-delay) Web Push test notification."""

    permission_classes = [IsActivePortalUser]

    def post(self, request):
        import time

        data = request.data if isinstance(request.data, dict) else {}
        try:
            delay = min(max(int(data.get("delay") or 0), 0), 4)
        except (TypeError, ValueError):
            delay = 0
        if delay > 0:
            time.sleep(delay)
        res = send_test_push_to_user(request.user, language=data.get("language"))
        if res.get("error"):
            code = 503 if "configured" in res["error"].lower() else 400
            return Response({"detail": res["error"], **res}, status=code)
        if res.get("sent", 0) == 0:
            return Response({"detail": "Push service rejected delivery for this device. Try disabling and re-enabling Push Notifications.", **res}, status=502)
        return Response({"detail": f"Test push notification sent to {res['sent']} device(s).", **res})

