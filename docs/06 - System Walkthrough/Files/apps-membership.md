# `apps/membership/` — Member Profiles, Enrollments, Trials, and Attendance

Module 1 of ProFit: owns member profiles (`MemberProfile`), membership periods (`Enrollment`), daily check-ins (`Attendance`), the single shared enrollment/renewal/trial/check-in services, and the Django-templated staff membership views.

---

## `apps/membership/apps.py` & `apps/membership/checks.py`
- **`apps.py` (`apps/membership/apps.py:4-10`):** `MembershipConfig` (`name = "apps.membership"`, `label = "membership"`). Its `ready()` method imports `checks` so Django runs the component check on startup/check.
- **`checks.py` (`apps/membership/checks.py:14-41`):**
  - `component_renders_check(app_configs, **kwargs)`: Renders `{% component "button" label="Save" variant="primary" %}{% endcomponent %}` using `django.template.Template` to prove `django-components` is wired properly. Returns `Error(id="membership.E001")` if rendering throws or returns empty output.

---

## `apps/membership/models.py`
- **Depends on:** `settings.AUTH_USER_MODEL`, `django.utils.timezone`.
- **Used by:** `apps/membership/services.py`, `apps/finance/`, `apps/billing/`, `apps/trainers/`, `api/`.

### `MemberProfile(models.Model)` (`apps/membership/models.py:14-60`)
- **Fields:**
  - `user`: `OneToOneField(AUTH_USER_MODEL, on_delete=CASCADE, related_name="member_profile")`
  - `membership_status`: `CharField(20)` choices `ACTIVE`, `EXPIRED`, `PENDING`, `TRIAL` (default `PENDING`)
  - `date_joined`: `DateField(default=timezone.localdate)`
  - `expiry_date`: `DateField(null=True, blank=True)`
  - `trial_ends_at`: `DateTimeField(null=True, blank=True)` — set only by `start_trial`
  - `phone`: `CharField(30, blank=True, default="")`
  - `address`: `CharField(255, blank=True, default="")`
  - `photo_data`: `TextField(blank=True, default="")` — base64 JPEG data URL
  - `onboarding_data`: `JSONField(default=dict, blank=True)`
- **Methods:**
  - `is_active_on(self, date) -> bool` (`apps/membership/models.py:45-55`): Returns `True` iff `membership_status == ACTIVE` and (`expiry_date is None` or `date <= expiry_date`).
  - `mark_expired(self)` (`apps/membership/models.py:57-60`): Sets `membership_status = EXPIRED` and saves `["membership_status"]`.

### `Enrollment(models.Model)` (`apps/membership/models.py:63-91`)
- **Fields:** `member` (FK `MemberProfile`, `CASCADE`, `related_name="enrollments"`), `start_date` (`DateField`), `end_date` (`DateField`), `created_by` (FK `AUTH_USER_MODEL`, `PROTECT`, `related_name="created_enrollments"`), `created_at` (`DateTimeField(auto_now_add=True)`).
- **Method `activate(self)` (`apps/membership/models.py:83-91`):** Sets `member.membership_status = ACTIVE` and `member.expiry_date = self.end_date`, saving those two fields.

### `Attendance(models.Model)` (`apps/membership/models.py:94-136`)
- **Fields:** `member` (FK `MemberProfile`, `CASCADE`, `related_name="attendances"`), `check_in_at` (`DateTimeField(default=timezone.now)`), `check_in_date` (`DateField(editable=False)`), `recorded_by` (FK `AUTH_USER_MODEL`, `PROTECT`, `related_name="recorded_attendances"`).
- **Meta:** `UniqueConstraint(fields=["member", "check_in_date"], name="unique_member_check_in_date")`, indexes on `["check_in_date"]` and `["member", "check_in_date"]`.
- **Method `save(self, *args, **kwargs)` (`apps/membership/models.py:131-136`):** Materializes `check_in_date = timezone.localdate(self.check_in_at or timezone.now())` (Asia/Manila day) before saving.

---

## `apps/membership/services.py`
- **Purpose:** Single source of truth for enrollment, renewal, trial lifecycle, access state, member creation/editing, PH phone normalization, and attendance check-in.
- **Constants (`apps/membership/services.py:64-71, 214-227`):**
  - `PLAN_DAYS = {"daily": 1, "monthly": 30, "quarterly": 90, "annual": 365, "other": 30}`
  - `TRIAL_DAYS = 7`
  - Error/status messages: `FULL_NAME_ERROR`, `PUBLIC_DUPLICATE_PHONE_ERROR`, `TRIAL_ENDED_MESSAGE`, `NO_MEMBERSHIP_MESSAGE`, `TRIAL_PROFILE_ONLY_MESSAGE`.
- **Exception `DuplicatePhoneError(ValidationError)` (`apps/membership/services.py:74-83`):** Carries `.matches` (`id`, `name`, `status`) so staff walk-in UI can prompt for shared family number confirmation.

### Functions in `apps/membership/services.py`
1. `enroll_member(member, start_date, end_date, created_by) -> Enrollment` (`apps/membership/services.py:17-37`):
   - Validates `end_date > start_date`. Inside `transaction.atomic()`, creates `Enrollment` and calls `enrollment.activate()`.
   - **Called from:** `renew_member`, `api/staff.py`, `api/staff_claims.py` (via `renew_member`), tests.
2. `record_attendance(member, check_in_at=None, recorded_by=None) -> Attendance` (`apps/membership/services.py:40-59`):
   - Creates `Attendance` inside `transaction.atomic()`. If `IntegrityError` occurs (same Manila day), fetches and returns the existing row for `(member, check_in_date=the_date)`.
3. `validate_full_name(name) -> tuple[str, str]` (`apps/membership/services.py:86-92`):
   - Collapses whitespace, requires at least two words where the first and last contain ASCII letters `[A-Za-z]`. Returns `(first, rest)`.
4. `normalize_ph_phone(raw) -> str` (`apps/membership/services.py:95-104`):
   - Strips non-digits, removes leading `63` (if `>=12` digits) or `0` (if `>=11` digits), returns last 10 digits or `""` if `<10`.
5. `find_members_by_phone(phone, *, exclude_member_id=None) -> list[MemberProfile]` (`apps/membership/services.py:107-119`):
   - Scans non-empty `MemberProfile.phone` values in Python and returns profiles whose `normalize_ph_phone` matches.
6. `_split_name(name) -> tuple[str, str]` (`apps/membership/services.py:122-124`):
   - Splits on first space without enforcing two words (used by Google OAuth fallback).
7. `create_member(*, name, email, password, phone="", address="", confirm_duplicate_phone=False) -> MemberProfile` (`apps/membership/services.py:127-182`):
   - Validates full name, validates real email (`validate_real_email`), checks duplicate `username`, optionally checks `find_members_by_phone` (raising `DuplicatePhoneError`), validates password, and inside `transaction.atomic()` creates active `User(role="MEMBER")` + `MemberProfile(membership_status=PENDING)`.
8. `update_member_profile(profile, *, name=None, phone=None, address=None) -> MemberProfile` (`apps/membership/services.py:185-202`):
   - Updates `User.first_name`/`last_name` (validated via `validate_full_name`) and `MemberProfile.phone`/`address`.
9. `renew_member(member, plan, created_by, start_date=None) -> Enrollment` (`apps/membership/services.py:205-211`):
   - Computes `end = start + timedelta(days=PLAN_DAYS[plan])` and delegates to `enroll_member`.
10. `start_trial(member, *, now=None) -> MemberProfile` (`apps/membership/services.py:230-236`):
    - Sets `membership_status = TRIAL` and `trial_ends_at = now + 7 days`.
11. `trial_is_active(member, *, today=None) -> bool` (`apps/membership/services.py:239-246`):
    - True if `TRIAL`, `trial_ends_at` set, and `today <= localdate(trial_ends_at)`.
12. `member_access(member, *, today=None) -> str` (`apps/membership/services.py:249-260`):
    - Returns `"ACTIVE"` if `member.is_active_on(today)`, `"TRIAL"` if `trial_is_active(...)`, else `"LOCKED"`. Never writes to DB.
13. `register_trial_member(*, name, email, password, phone="") -> MemberProfile` (`apps/membership/services.py:263-284`):
    - Validates full name and 10–13 digit phone, blocks duplicate phone with `PUBLIC_DUPLICATE_PHONE_ERROR`, calls `create_member(..., confirm_duplicate_phone=True)`, marks `tos_accepted_at` and `privacy_accepted_at` on the `User`, and calls `start_trial(profile)`.
14. `check_in_member(member, recorded_by) -> Attendance` (`apps/membership/services.py:287-296`):
    - Verifies `member.is_active_on(today)` (refuses `TRIAL`/`PENDING`/`EXPIRED` with `ValidationError`), then calls `record_attendance`.

---

## `apps/membership/views.py`, `urls.py`, `admin.py`
- **`views.py` (`apps/membership/views.py:17-50`):**
  - `_search_members(query)`: Filters `MemberProfile` by `user__username__icontains`.
  - `member_list(request)` (`@role_required(can_manage_enrollment)`): Renders `templates/membership/member_list.html`.
  - `member_search(request)` (`@role_required(can_manage_enrollment)`): HTMX partial returning `templates/membership/_member_rows.html`.
  - `member_detail(request, pk)` (`@role_required(can_view_attendance)`): Renders `templates/membership/member_detail.html` with attendance history.
- **`urls.py` (`/membership/*`):** `""` (`member_list`), `"search/"` (`member_search`), `"<int:pk>/"` (`member_detail`).
- **`admin.py`:** Registers `MemberProfileAdmin`, `EnrollmentAdmin`, `AttendanceAdmin`.

---

## Migrations & Tests
- **Migrations (`apps/membership/migrations/`):**
  - `0001_initial.py`: Creates `MemberProfile`, `Enrollment`, and `Attendance` (with `unique_member_check_in_date`).
  - `0002_memberprofile_phone_address.py`: Adds `phone` and `address` to `MemberProfile`.
  - `0003_memberprofile_photo_data.py`: Adds `photo_data` to `MemberProfile`.
  - `0004_attendance_attendance_date_idx_and_more.py`: Adds indexes `attendance_date_idx` and `attendance_member_date_idx`.
  - `0005_memberprofile_trial_ends_at_and_more.py`: Adds `trial_ends_at` and `TRIAL` status choice.
  - `0006_memberprofile_onboarding_data.py`: Adds `onboarding_data` JSONField.
- **Tests (`apps/membership/tests/`):** `test_access.py`, `test_api.py`, `test_member_profile_edit.py`, `test_name_phone_and_cashiers.py`, `test_services.py`, `test_staff_api.py`.
