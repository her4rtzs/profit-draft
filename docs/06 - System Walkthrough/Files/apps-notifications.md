# `apps/notifications/` — In-App & Email Mirror Notifications

Provides database-stored per-user notifications (`Notification`) with unread tracking and best-effort email mirroring.

---

## `apps/notifications/apps.py`
- **Code (`apps/notifications/apps.py:4-7`):** `NotificationsConfig` (`name = "apps.notifications"`, `verbose_name = "Notifications"`).

---

## `apps/notifications/models.py`
- **Depends on:** `settings.AUTH_USER_MODEL`.
- **Used by:** `apps/notifications/services.py`, `apps/accounts/activity.py`, `api/notifications.py`.

### `Notification(models.Model)` (`apps/notifications/models.py:5-36`)
- **Kind enum:** `ANNOUNCEMENT`, `TRAINER`, `MEMBERSHIP`, `PAYMENT`, `GENERAL`.
- **Fields:**
  - `recipient`: FK `AUTH_USER_MODEL`, `CASCADE`, `related_name="notifications"`
  - `kind`: `CharField(20)`, default `GENERAL`
  - `title`: `CharField(160)`
  - `body`: `TextField(blank=True, default="")`
  - `link`: `CharField(255, blank=True, default="")`
  - `created_at`: `DateTimeField(auto_now_add=True)`
  - `read_at`: nullable `DateTimeField` (`NULL` = unread)
- **Meta:** Ordered `["-created_at", "-id"]`, indexed on `["recipient", "read_at"]`.

---

## `apps/notifications/services.py`
- **Purpose:** Creates, emails, counts, marks read, and deletes notifications strictly scoped to recipients.
- **Depends on:** `apps.accounts.services.role_home_url`, `django.core.mail.send_mail`, `settings.SITE_BASE_URL` / `DEFAULT_FROM_EMAIL`.
- **Used by:** `apps/finance/services.py`, `apps/billing/services.py`, `apps/trainers/services.py`, `apps/announcements/services.py`, `api/claims.py`, `api/staff_claims.py`, `api/member.py`, `api/notifications.py`.

### Functions in `apps/notifications/services.py`
1. `_portal_url(link)` (`apps/notifications/services.py:18-30`): Normalizes relative paths against `SITE_BASE_URL` (replacing `www.functionalfitnessgym.site` or `*.vercel.app` with `https://functionalfitnessgym.site`).
2. `_send_notification_emails(notifications)` (`apps/notifications/services.py:33-81`): Best-effort HTML + plain-text email mirror for active recipients with `@` in email; logs warning on error and never raises so notification writes never roll back.
3. `notify(recipient, title, *, kind=GENERAL, body="", link="")` (`apps/notifications/services.py:84-96`): Creates one `Notification` and calls `_send_notification_emails`.
4. `notify_many(recipients, title, *, kind=GENERAL, body="", link="")` (`apps/notifications/services.py:99-108`): Bulk-creates notifications and sends emails.
5. `unread_count(user)` (`apps/notifications/services.py:111-112`): Count of unread notifications for `user`.
6. `mark_read(user, notification_id)` (`apps/notifications/services.py:115-123`): Marks one notification read for `user` (raises `LookupError` if not found/not theirs).
7. `mark_all_read(user)` (`apps/notifications/services.py:126-127`): Marks all unread notifications for `user` as read.
8. `delete_notification(user, notification_id)` (`apps/notifications/services.py:130-137`): Deletes one notification owned by `user`.
9. `clear_notifications(user, *, read_only=False)` (`apps/notifications/services.py:140-146`): Deletes all (or only read) notifications for `user`.

---

## Migrations & Tests
- **Migrations (`apps/notifications/migrations/`):**
  - `0001_initial.py`: Creates `Notification` with `notif_recipient_read_idx` index.
- **Tests (`apps/notifications/tests/test_notifications_api.py`):** Tests listing, unread count, mark-one/all read, cross-user isolation, anonymous rejection, renewal notifications, delete/clear, email mirroring, and email-failure resilience.
