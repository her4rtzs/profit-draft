# `apps/trainers/` — Trainer Profiles, Assignments, Requests & Weekly Schedules

Manages personal trainer profiles (`TrainerProfile`), member-to-trainer assignments (`TrainerAssignment`), member coach requests (`TrainerRequest`), recurring coaching classes (`TrainerSession`), and trainer attendance analytics.

---

## `apps/trainers/apps.py`
- **Code (`apps/trainers/apps.py:4-7`):** `TrainersConfig` (`name = "apps.trainers"`, `verbose_name = "Trainers"`).

---

## `apps/trainers/models.py`
- **Depends on:** `settings.AUTH_USER_MODEL`, `"membership.MemberProfile"`.
- **Used by:** `apps/trainers/services.py`, `apps/accounts/activity.py`, `api/trainers.py`, `api/staff.py`, `api/member.py`.

### `TrainerProfile(models.Model)` (`apps/trainers/models.py:5-32`)
- **Status enum (`TrainerProfile.Status`):** `active`, `on_leave`, `inactive`.
- **Fields:** `user` (OneToOne `AUTH_USER_MODEL`, `CASCADE`, `limit_choices_to={"role": "TRAINER"}`), `phone`, `specialization`, `bio`, `availability`, `max_members` (`PositiveSmallIntegerField`, default 20), `status` (default `"active"`), `is_active` (`BooleanField`, default `True`), `created_at`.

### `TrainerAssignment(models.Model)` (`apps/trainers/models.py:35-50`)
- **Fields:** `member` (FK `MemberProfile`, `CASCADE`), `trainer` (FK `TrainerProfile`, `PROTECT`), `assigned_by` (nullable FK `User`, `SET_NULL`), `assigned_at`, `ended_at` (nullable; `NULL` = active assignment). Indexed on `["member", "ended_at"]`.

### `TrainerRequest(models.Model)` (`apps/trainers/models.py:53-75`)
- **Status enum:** `PENDING`, `APPROVED`, `DECLINED`, `CANCELLED`.
- **Fields:** `member` (FK `MemberProfile`, `CASCADE`), `trainer` (nullable FK `TrainerProfile`, `SET_NULL`), `note`, `status`, `decided_by` (nullable FK `User`, `SET_NULL`), `created_at`, `decided_at`.

### `TrainerSession(models.Model)` (`apps/trainers/models.py:78-114`)
- **Fields:** `trainer` (FK `TrainerProfile`, `CASCADE`, `related_name="sessions"`), `name`, `day_of_week` (`0=Sunday..6=Saturday`), `start_time` (`"HH:MM"`), `duration_mins` (default 45), `capacity` (default 12), `room` (default `"Main Floor"`), `notes`, `is_active` (default `True`), `created_at`, `updated_at`. Indexed on `["trainer", "day_of_week"]`.

---

## `apps/trainers/services.py`
- **Purpose:** Schema-safe trainer queries, capacity/status validation, assignment history tracking, request workflows, and Asia/Manila attendance analytics.
- **Depends on:** `apps/notifications.services` (`notify`, `notify_many`), `apps/membership.models` (`Attendance`, `Enrollment`, `MemberProfile`).

### Schema-Safe Helpers (`apps/trainers/services.py:15-75`)
- `_db_cache_key(item)` (`apps/trainers/services.py:18-23`): Keys schema cache by `(connection.alias, DB name, item)` so tests and PostgreSQL do not collide.
- `_table_has_column`, `has_trainer_phone_column()`, `has_trainer_status_column()`, `has_trainer_session_table()` (`apps/trainers/services.py:26-66`): Inspects DB tables/columns before querying newly migrated fields.
- `defer_missing_trainer_fields(qs, prefix="")` (`apps/trainers/services.py:69-75`): Defers `phone` and/or `status` if not yet migrated.

### Assignment & Request Functions (`apps/trainers/services.py:78-213`)
- `_name(user)` & `member_name(member)`: Display helper (`user.get_full_name() or user.username`).
- `current_assignment(member)` (`apps/trainers/services.py:86-91`): Active `TrainerAssignment` (`ended_at__isnull=True`).
- `load(trainer)` (`apps/trainers/services.py:94-95`): Count of active assignments for `trainer`.
- `has_room(trainer, *, ignore_member=None)` (`apps/trainers/services.py:98-102`): True if active load `< trainer.max_members`.
- `_unassignable_reason(trainer)` & `is_trainer_assignable(trainer)` (`apps/trainers/services.py:105-125`): Checks `user.is_active`, `trainer.status == "active"`, and `trainer.is_active`.
- `assign_trainer(member, trainer, *, actor)` (`apps/trainers/services.py:128-154`): Validates assignable & capacity, ends prior assignment (`ended_at=now`), creates new `TrainerAssignment`, and notifies old trainer, member, and new trainer.
- `remove_trainer(member, *, actor)` (`apps/trainers/services.py:157-168`): Ends current assignment and notifies member + trainer.
- `request_trainer(member, *, trainer=None, note="")` (`apps/trainers/services.py:171-183`): Prevents duplicate pending requests, validates trainer if chosen, creates `TrainerRequest`, and notifies all active `OWNER`s (`link="trainers.html"`).
- `cancel_request(req)` (`apps/trainers/services.py:186-192`): Cancels a `PENDING` request.
- `decide_request(req, *, approve, actor, trainer=None)` (`apps/trainers/services.py:195-213`): Approves (calling `assign_trainer`) or declines (`notify` member) inside `transaction.atomic()`.

### Attendance Analytics (`apps/trainers/services.py:228-546`)
- `compute_attendance_bucket_metrics(checked_in, scheduled)` (`apps/trainers/services.py:249-269`): Computes `checked_in`, `scheduled` (`>= checked_in`), `missed`, and `attendance_rate` (`None` when `scheduled == 0`).
- `get_trainer_assigned_members(profile)` (`apps/trainers/services.py:278-301`): Returns `(assigned_ids, assigned_members)` for a trainer's active roster.
- `build_trainer_attendance_series(...)` (`apps/trainers/services.py:304-546`): Validates `member_id` against `assigned_ids` (403 if unassigned, 400 if malformed), parses dates (default 14 days / 8 weeks / 6 months / 3 years), enforces `MAX_ATTENDANCE_BUCKETS = 60`, counts `Attendance` check-ins vs expected visits (from `Enrollment` spans and `MemberProfile.is_active_on`) per Asia/Manila day, and returns `(http_status, payload)`.

---

## Migrations & Tests
- **Migrations (`apps/trainers/migrations/`):**
  - `0001_initial.py`: Creates `TrainerProfile`, `TrainerAssignment`, and `TrainerRequest`.
  - `0002_trainerprofile_phone.py`: Adds `TrainerProfile.phone`.
  - `0003_trainerprofile_status.py`: Adds `TrainerProfile.status` (`active`, `on_leave`, `inactive`).
  - `0004_trainersession.py`: Creates `TrainerSession` with index `trainer_sess_dow_idx`.
- **Tests (`apps/trainers/tests/test_trainers.py`):** Covers assignment, capacity, requests, attendance series bucketing/RBAC, invites/temp passwords, status transitions, account deactivation, and session CRUD.
