"""Web Push (VAPID) delivery and localized notification formatting for ProFit.

All push payloads use title "ProFit" and icon "/logo.jpg", with a concise body
formatted in English ("en") or Taglish ("tl") based on the recipient's language
setting. Failures never interrupt in-app notifications or core transactions, and
no PII or push endpoint URLs are ever logged.
"""

import json
import logging
from urllib.parse import urlparse

from django.conf import settings
from django.db import DatabaseError

logger = logging.getLogger("profit.notifications")

PUSH_TIMEOUT_SECONDS = 4
PUSH_ICON = "/logo.jpg"
PUSH_BADGE = "/static/icons/icon-192.png"
PUSH_TITLE = "ProFit"


def normalize_push_language(raw):
    val = str(raw or "").strip().lower()
    if val in ("tl", "fil", "tagalog", "taglish"):
        return "tl"
    return "en"


def is_push_configured():
    return bool(
        getattr(settings, "VAPID_PUBLIC_KEY", "")
        and getattr(settings, "VAPID_PRIVATE_KEY", "")
    )


def _portal_target_url(note):
    clean = str(getattr(note, "link", "") or "").strip()
    if not clean:
        role = str(getattr(getattr(note, "recipient", None), "role", "")).upper()
        if role == "TRAINER":
            return "/trainer/notifications"
        if role == "MEMBER":
            return "/dashboard"
        return "/notifications"
    if clean.startswith(("http://", "https://")):
        parsed = urlparse(clean)
        clean = parsed.path or "/dashboard"
        if parsed.fragment:
            clean = f"{clean}#{parsed.fragment}"
    clean = "/" + clean.lstrip("/")
    if clean.startswith("/member-home.html"):
        frag = clean.split("#", 1)[1] if "#" in clean else ""
        return f"/dashboard#{frag}" if frag else "/dashboard"
    if clean.startswith("/member-home"):
        frag = clean.split("#", 1)[1] if "#" in clean else ""
        return f"/dashboard#{frag}" if frag else "/dashboard"
    if clean.endswith(".html"):
        base, *rest = clean.split("#", 1)
        base = base[:-5] or "/dashboard"
        return f"{base}#{rest[0]}" if rest else base
    return clean


def format_push_message(note, language="en"):
    """Build {title, body, icon, badge, url, tag} in English or Taglish."""
    lang = normalize_push_language(language)
    kind = str(getattr(note, "kind", "") or "GENERAL").upper()
    raw_title = str(getattr(note, "title", "") or "").strip()
    raw_body = str(getattr(note, "body", "") or "").strip()
    lower_title = raw_title.lower()

    if lang == "tl":
        if "expiring" in lower_title or "expire" in lower_title:
            body = raw_body or "Malapit nang mag-expire ang membership mo. Mag-renew na sa ProFit!"
            if "expires in" in raw_body.lower() and "(" in raw_body:
                when = raw_body.split("(", 1)[1].split(")", 1)[0].strip()
                body = f"Mag-e-expire na ang membership mo sa loob ng 7 araw ({when}). Mag-renew na sa desk o GCash!"
        elif "approved" in lower_title or "confirmed" in lower_title:
            body = f"Approved na ang GCash payment mo! {raw_body}".strip()
        elif "rejected" in lower_title:
            body = f"Hindi na-approve ang GCash payment mo. {raw_body}".strip()
        elif "renewed" in lower_title or "membership active" in lower_title:
            body = f"Active na ang gym membership mo! {raw_body}".strip()
        elif kind == "ANNOUNCEMENT":
            topic = raw_title.removeprefix("New announcement:").strip() or raw_title
            body = f"May bagong announcement: {topic}" + (f" — {raw_body}" if raw_body else "")
        elif "schedule" in lower_title or "session" in lower_title:
            body = f"May pagbabago sa schedule: {raw_body or raw_title}"
        elif kind == "TRAINER":
            body = f"May message galing sa coach: {raw_body or raw_title}"
        else:
            body = raw_body or raw_title or "May bagong update sa ProFit."
    else:
        if "expiring" in lower_title:
            body = raw_body or "Your ProFit membership expires in 7 days. Renew early at the desk or via GCash."
        elif "approved" in lower_title or "confirmed" in lower_title:
            body = f"Payment confirmed! {raw_body}".strip()
        elif "rejected" in lower_title:
            body = f"Payment update: {raw_body or 'Your GCash payment was rejected.'}".strip()
        elif "renewed" in lower_title or "membership active" in lower_title:
            body = f"Membership confirmed! {raw_body}".strip()
        elif kind == "ANNOUNCEMENT":
            topic = raw_title.removeprefix("New announcement:").strip() or raw_title
            body = f"New announcement: {topic}" + (f" — {raw_body}" if raw_body else "")
        elif "schedule" in lower_title or "session" in lower_title:
            body = f"{raw_title}: {raw_body}" if raw_body else raw_title
        elif kind == "TRAINER":
            body = f"Coach update: {raw_body or raw_title}" if raw_body else raw_title
        else:
            body = f"{raw_title}: {raw_body}" if (raw_title and raw_body) else (raw_body or raw_title or "New update in ProFit.")

    if len(body) > 180:
        body = body[:177].rstrip() + "..."

    return {
        "title": PUSH_TITLE,
        "body": body,
        "icon": PUSH_ICON,
        "badge": PUSH_BADGE,
        "url": _portal_target_url(note),
        "tag": f"profit-{kind.lower()}-{getattr(note, 'pk', 'msg')}",
    }


def _vapid_claims():
    subject = str(getattr(settings, "VAPID_SUBJECT", "") or "").strip() or "mailto:noreply@functionalfitnessgym.site"
    return {"sub": subject}


def _load_vapid_signer(raw_key):
    """Parse raw base64url, PEM, or \\n-escaped PEM VAPID private key cleanly."""
    from py_vapid import Vapid

    key = str(raw_key or "").strip().strip('"').strip("'")
    if "BEGIN " in key:
        pem_text = key.replace("\\n", "\n")
        return Vapid.from_pem(pem_text.encode("utf-8"))
    return Vapid.from_string(key)


def _dispatch_webpush(*, subscription_info, data, vapid_private_key, vapid_claims, timeout):
    from pywebpush import webpush

    signer = _load_vapid_signer(vapid_private_key)
    return webpush(
        subscription_info=subscription_info,
        data=data,
        vapid_private_key=signer,
        vapid_claims=vapid_claims,
        timeout=timeout,
    )


def send_test_push_to_user(user, language=None):
    """Send an immediate test Web Push notification to all registered devices for ``user``."""
    if not is_push_configured():
        return {"sent": 0, "failed": 0, "error": "Push notifications are not configured on this server yet."}

    from .models import Notification, PushSubscription

    subs = list(
        PushSubscription.objects.filter(user=user)
        .only("id", "endpoint", "p256dh", "auth", "language")
    )
    if not subs:
        return {"sent": 0, "failed": 0, "error": "Enable Push Notifications on this device first."}

    user_ob = getattr(user, "onboarding_data", None) or {}
    fallback_lang = normalize_push_language(language or user_ob.get("language"))
    private_key = settings.VAPID_PRIVATE_KEY
    claims = _vapid_claims()

    try:
        from pywebpush import WebPushException
    except ImportError:
        WebPushException = Exception

    sent = 0
    failed = 0
    stale_ids = []
    for sub in subs:
        lang = normalize_push_language(language or sub.language or fallback_lang)
        body = (
            "Gumagana na ang ProFit app notifications sa phone mo kahit sarado ang app!"
            if lang == "tl"
            else "ProFit push notifications are working on this device!"
        )
        payload = {
            "title": PUSH_TITLE,
            "body": body,
            "icon": PUSH_ICON,
            "badge": PUSH_BADGE,
            "url": _portal_target_url(Notification(recipient=user, kind=Notification.Kind.GENERAL)),
            "tag": f"profit-test-{getattr(user, 'pk', '0')}",
        }
        sub_info = {
            "endpoint": sub.endpoint,
            "keys": {"p256dh": sub.p256dh, "auth": sub.auth},
        }
        try:
            _dispatch_webpush(
                subscription_info=sub_info,
                data=json.dumps(payload),
                vapid_private_key=private_key,
                vapid_claims=claims,
                timeout=PUSH_TIMEOUT_SECONDS,
            )
            sent += 1
        except WebPushException as exc:
            status_code = getattr(getattr(exc, "response", None), "status_code", None)
            if status_code in (404, 410):
                stale_ids.append(sub.id)
            failed += 1
            logger.warning("event=push_test_failed status=%s", status_code or "err")
        except Exception:
            failed += 1
            logger.warning("event=push_test_error")

    if stale_ids:
        try:
            PushSubscription.objects.filter(id__in=stale_ids).delete()
        except DatabaseError:
            pass

    return {"sent": sent, "failed": failed}


def send_push_for_notifications(notifications):
    """Best-effort Web Push delivery for created Notification rows."""
    if not notifications or not is_push_configured():
        return 0

    from .models import PushSubscription

    recipient_ids = {getattr(n, "recipient_id", None) for n in notifications if getattr(n, "recipient_id", None)}
    if not recipient_ids:
        return 0

    try:
        subs = list(
            PushSubscription.objects.filter(
                user_id__in=recipient_ids,
                user__is_active=True,
            ).only("id", "user_id", "endpoint", "p256dh", "auth", "language")
        )
    except DatabaseError:
        return 0

    if not subs:
        return 0

    subs_by_user = {}
    for sub in subs:
        subs_by_user.setdefault(sub.user_id, []).append(sub)

    private_key = settings.VAPID_PRIVATE_KEY
    claims = _vapid_claims()
    stale_ids = []
    sent_count = 0

    try:
        from pywebpush import WebPushException
    except ImportError:
        WebPushException = Exception

    for note in notifications:
        user_subs = subs_by_user.get(getattr(note, "recipient_id", None), ())
        if not user_subs:
            continue
        for sub in user_subs:
            payload = format_push_message(note, language=sub.language)
            sub_info = {
                "endpoint": sub.endpoint,
                "keys": {
                    "p256dh": sub.p256dh,
                    "auth": sub.auth,
                },
            }
            try:
                _dispatch_webpush(
                    subscription_info=sub_info,
                    data=json.dumps(payload),
                    vapid_private_key=private_key,
                    vapid_claims=claims,
                    timeout=PUSH_TIMEOUT_SECONDS,
                )
                sent_count += 1
            except WebPushException as exc:
                status_code = getattr(getattr(exc, "response", None), "status_code", None)
                if status_code in (404, 410):
                    stale_ids.append(sub.id)
                logger.warning("event=push_delivery_failed kind=%s status=%s", note.kind, status_code or "err")
            except Exception:
                logger.warning("event=push_delivery_error kind=%s", note.kind)

    if stale_ids:
        try:
            PushSubscription.objects.filter(id__in=stale_ids).delete()
        except DatabaseError:
            pass

    return sent_count
