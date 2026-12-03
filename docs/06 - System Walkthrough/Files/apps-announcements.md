# `apps/announcements/` — Gym Announcements Lifecycle

Manages draft, published, and archived gym announcements (`Announcement`) with audience targeting, pinning limits, publication dates, notification fan-out, and schema-verification management command.

---

## `apps/announcements/apps.py`
- **Code (`apps/announcements/apps.py:4-7`):** `AnnouncementsConfig` (`name = "apps.announcements"`, `verbose_name = "Announcements"`).

---

## `apps/announcements/models.py`
- **Depends on:** `settings.AUTH_USER_MODEL`.
- **Used by:** `apps/announcements/services.py`, `apps/accounts/activity.py`, `api/announcements.py`.

### `Announcement(models.Model)` (`apps/announcements/models.py:5-46`)
- **Status enum:** `DRAFT`, `PUBLISHED`, `ARCHIVED`.
- **Audience enum:** `everyone` (`"Members and trainers"`), `members` (`"Members only"`), `trainers` (`"Trainers only"`), `ALL` (`"All members"`), `SELECTED` (`"Selected members"`).
- **Fields:** `title` (`CharField(160)`), `message` (`TextField`), `status`, `audience`, `event_date` (nullable `DateField`), `publish_on` (nullable `DateField`), `pinned` (`BooleanField`), `recipients` (`ManyToManyField(AUTH_USER_MODEL)`), `created_by` (nullable FK `User`, `SET_NULL`), `published_at`, `archived_at`, `created_at`, `updated_at`.
- **Meta:** Ordered `["-pinned", "-publish_on", "-id"]`, indexed on `["status"]`.

---

## `apps/announcements/services.py`
- **Purpose:** Encapsulates announcement visibility filtering, pin caps (`MAX_PINNED = 3`), draft/publish/archive transitions, notification delivery, and staff dashboard stats.
- **Constants (`apps/announcements/services.py:16-18`):** `MAX_PINNED = 3`, `MAX_TITLE_LENGTH = 80`, `MAX_BODY_LENGTH = 600`.
- **Functions:**
  - `normalize_audience(value)` (`apps/announcements/services.py:34-47`) & `normalize_status(value)` (`apps/announcements/services.py:50-60`): Validates and normalizes audience/status strings.
  - `visible_to(user)` (`apps/announcements/services.py:63-87`): Returns `PUBLISHED` announcements with `publish_on <= today` (or null) filtered by user's role (`MEMBER`/`OWNER`/`CASHIER` see `ALL`/`everyone`/`members` or `SELECTED` where `recipients=user`; `TRAINER` sees `ALL`/`everyone`/`trainers`).
  - `_resolve_user_ids(member_ids)` (`apps/announcements/services.py:90-98`): Resolves `MemberProfile` IDs to `user_id`s, raising `ValidationError` if any are missing.
  - `_check_pin_room(announcement)` (`apps/announcements/services.py:101-110`): Limits active pinned published announcements to `MAX_PINNED = 3`.
  - `create_draft(...)` (`apps/announcements/services.py:113-191`): Creates a draft announcement. Includes a fallback that executes `ALTER TABLE ... ADD COLUMN IF NOT EXISTS event_date` or raw `INSERT INTO announcements_announcement` if the `event_date` migration wasn't applied.
  - `create_announcement(...)` (`apps/announcements/services.py:194-222`): Creates draft then calls `publish(note)` or `archive(note)` inside one transaction if requested.
  - `update(note, ...)` (`apps/announcements/services.py:225-293`): Enforces read-only archived rule (unless status changes) and blocks changing audience/date on already-published announcements; supports status transitions and `event_date` column fallback.
  - `publish(note)` (`apps/announcements/services.py:296-343`): Rejects future `publish_on`, requires `recipients` for `SELECTED`, checks pin cap, sets `status=PUBLISHED`, `published_at`, and calls `notify_many(...)` (swallowing notification errors) with links `"member-home.html#announcements"` or `"trainer/announcements.html"`.
  - `archive(note)` (`apps/announcements/services.py:346-360`): Marks `ARCHIVED`, unpins, sets `archived_at`.
  - `delete_announcement(note)` (`apps/announcements/services.py:363-364`): Hard-deletes the announcement row.
  - `_safe_date(val)` & `get_staff_stats_and_counts()` (`apps/announcements/services.py:367-430`): Computes status tab counts and KPI stats (`total`, `published_this_month`, `drafts`, `live_now`, `people_count`).

---

## Management Command, Migrations & Tests
- **`management/commands/verify_announcements.py` (`apps/announcements/management/commands/verify_announcements.py:8-44`):** `Command` checking whether `announcements_announcement`, `announcements_announcement_recipients`, and `event_date` exist, with optional `--apply` flag to run `call_command("migrate", "announcements")`.
- **Migrations (`apps/announcements/migrations/`):**
  - `0001_initial.py`: Creates `Announcement` and `announce_status_idx`.
  - `0002_announcement_event_date_alter_announcement_audience_and_more.py`: Adds `event_date`, expands `audience` choices, makes `message` blankable.
- **Tests (`apps/announcements/tests/test_announcements_api.py`):** Covers draft hiding, audience filtering, selected recipients, archiving, edits/deletes, length limits, 3-pin cap, future date rejection, Owner-only RBAC, and stats/counts.
