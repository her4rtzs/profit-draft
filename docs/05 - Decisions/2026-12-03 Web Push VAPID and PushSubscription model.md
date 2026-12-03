---
date: 2026-12-03
status: accepted
tags: [decision]
---
# Web Push VAPID and PushSubscription model
- Decision: Add `pywebpush>=2.0.0` to `requirements.txt` and `pyproject.toml`, create `notifications.PushSubscription` (`apps/notifications/migrations/0002_pushsubscription.py`), expose `/api/push/{config,subscribe,unsubscribe,preference,test}/`, clear device subscriptions on `/api/auth/logout/`, dispatch Web Push alerts (`title="ProFit"`, `icon="/logo.jpg"`) in English or Taglish across 7-day expiry reminders (`send_expiring_membership_notifications` + `send_expiry_reminders`), payment approvals/rejections, announcements, schedule changes, and trainer messages, expose Push & Language controls + a 3-second delayed Test Notification button in Settings across all portals, and allow `web/sw.js` to stay registered on secure localhost HTTP contexts (while keeping `fetch` uncached on `IS_LOCAL_DEV`) so Web Push works both locally and on HTTPS production.
- Reason: Real phone top-of-screen notifications require standard Web Push with VAPID keys delivered through the Service Worker even when the app is closed, without relying on Gmail/email or paid third-party push gateways. Removing only `self.registration.unregister()` while keeping `fetch` uncached on `IS_LOCAL_DEV` lets localhost developers test push notifications while keeping CSS/JS edits live.
- Trade-offs: Adds one Python dependency (`pywebpush` + crypto/HTTP dependencies) and one database table requiring `migrate`, Supabase RLS enabled with no policies, and operator-provided `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` environment variables (generated via `python manage.py generate_vapid_keys`). Supersedes [[2026-11-27 Disable service worker on localhost HTTP]].
- Evidence: `requirements.txt`, `pyproject.toml`, `profit/settings.py`, `apps/notifications/models.py`, `apps/notifications/migrations/0002_pushsubscription.py`, `apps/notifications/push.py`, `apps/notifications/services.py`, `apps/notifications/management/commands/generate_vapid_keys.py`, `apps/notifications/management/commands/send_expiry_reminders.py`, `api/notifications.py`, `api/member.py`, `api/trainers.py`, `api/urls.py`, `web/sw.js`, `web/api.js`, `web/site-footer.js`, `web/settings.html`, `web/settings.js`, `web/member-tabs.js`, `web/trainer/settings.html`, `apps/notifications/tests/test_push.py`, `profit/tests/test_installable.py`; verified with `python manage.py check` and `DATABASE_URL="sqlite:///:memory:" python manage.py test profit.tests.test_installable apps.notifications apps.accounts.tests.test_session_lifetime` (32/32 OK).

## Related
- [[2026-11-27 Disable service worker on localhost HTTP]]
- [[2026-11-27 Safe offline read mode with auto-refresh and logout wipe]]
