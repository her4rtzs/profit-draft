# `api/` — Django REST Framework & Session Auth API

Mounted at `/api/` (`profit/urls.py:11`). Uses Django's `SessionAuthentication` (`profit/settings.py:300-302`) and `CsrfViewMiddleware` for session/cookie security, with plain Django views for auth/CSRF and DRF `APIView`/`ViewSet` classes for domain endpoints.

---

## `api/urls.py`
- **Purpose:** Registers all `/api/*` paths, `DefaultRouter` (`membership`, `attendance`), and `SimpleRouter` (`staff/members`).
- **Note:** `api/index.py` is covered in [[profit-config]].

---

## `api/permissions.py`
- **Purpose:** Request-time member access enforcement (trial/active/locked) and active-staff DRF permissions.
- **Classes:**
  - `MemberAccess(BasePermission)` (`api/permissions.py:20-46`): Lets non-`MEMBER` roles pass through (they have their own role checks). For `MEMBER`, loads `MemberProfile` and calls `member_access(profile)`. Raises `PermissionDenied` (`TRIAL_ENDED_MESSAGE` / `NO_MEMBERSHIP_MESSAGE`) if `"LOCKED"` (unless `allow_locked_portal=True`), or `TRIAL_PROFILE_ONLY_MESSAGE` if `"TRIAL"` (unless `allow_trial=True`).
  - `TrialAllowedMemberAccess(MemberAccess)` (`api/permissions.py:49-53`): Sets `allow_trial = True` and `allow_locked_portal = True` so trial and locked members can view their own profile, submit GCash claims, and request deactivation.
  - `CanReviewClaims(BasePermission)` (`api/permissions.py:56-66`): Requires authenticated, `is_active`, and `role in ("OWNER", "CASHIER")`.
  - `IsActiveOwner(BasePermission)` (`api/permissions.py:69-79`): Requires authenticated, `is_active`, and `role == "OWNER"`.

---

## `api/serializers.py`
- **Purpose:** DRF serializers for member reads and staff member/attendance/payment inputs & outputs.
- **Constants:** `PLAN_CHOICES = ["daily", "monthly", "quarterly", "annual", "other"]` (`api/serializers.py:33`).
- **Serializers:**
  - `MemberProfileSerializer` (`api/serializers.py:13-19`): Read-only `id`, `membership_status`, `date_joined`, `expiry_date`.
  - `AttendanceSerializer` (`api/serializers.py:22-28`): Read-only `id`, `check_in_at`, `check_in_date`.
  - `StaffMemberSerializer` (`api/serializers.py:36-109`): Exposes `id`, `name`, `email`, `is_active`, `photo` (`MemberProfile.photo_data` or `User.avatar_data`), `phone`, `address`, `membership_status`, `plan` (latest non-empty plan from prefetched/queried `ManualPayment` or `Subscription`), `date_joined`, `expiry_date`, `trainer` (`{id, name}` from active `TrainerAssignment`).
  - `StaffMemberCreateSerializer` (`api/serializers.py:111-132`): Validates `name` (via `validate_full_name`), `email`, `password` (min 8), optional `phone`, `address`, `plan`, `start_date`, `confirm_duplicate_phone`.
  - `StaffMemberUpdateSerializer` (`api/serializers.py:135-148`): Validates partial updates to `name`, `phone`, `address`.
  - `RenewSerializer` (`api/serializers.py:151-153`): `plan` + optional `start_date`.
  - `CheckInSerializer` (`api/serializers.py:156-157`): `member_id`.
  - `StaffAttendanceSerializer` (`api/serializers.py:160-173`): Read-only `id`, `member_id`, `name`, `check_in_at`, `check_in_date`.
  - `ManualPaymentSerializer` (`api/serializers.py:178-219`): Formats `ref` (`P-00001`), `member_id`, `name`, `plan`, `method`, `amount_centavos`, `paid_on`, schema-safe `status`/`void_reason`/`voided_at`, `created_at`.
  - `RecordPaymentSerializer` (`api/serializers.py:222-237`): Validates `member_id`, `plan`, `method` (`CASH`/`GCASH`), optional `paid_on`, `reference_number` (required if `method == GCASH`).
  - `VoidPaymentSerializer` (`api/serializers.py:240-243`): Non-blank `reason` (`<= 300` chars).

---

## `api/views.py`
- **Purpose:** Member self-service DRF `ReadOnlyModelViewSet`s (`DefaultRouter`).
- **Viewsets:**
  - `MemberProfileViewSet` (`api/views.py:25-47`): `permission_classes = [TrialAllowedMemberAccess]`; exposes `GET /api/membership/me/` returning `MemberProfileSerializer` (or 404 if no profile).
  - `MyAttendanceViewSet` (`api/views.py:50-75`): `permission_classes = [MemberAccess, CanViewAttendance]` (`list` uses `[MemberAccess(), IsAuthenticated()]` and scopes queryset to `member__user=request.user`, while detail reads enforce `CanViewAttendance` object-level check).

---

## `api/auth.py`
- **Purpose:** Plain Django views (so `CsrfViewMiddleware` protects POSTs) for CSRF, session login/logout/profile, password management, OTP signup/reset resends, Google Sign-In/OAuth2/linking/settings connect, first-login onboarding gate JSON APIs, and per-user activity log.
- **Role Mapping:** `WEB_ROLE = {"OWNER": "ADMIN", "CASHIER": "CASHIER", "TRAINER": "TRAINER", "MEMBER": "MEMBER"}` (`api/auth.py:67`).
- **Helper Functions:**
  - `_log_google_db_error(step, exc)` (`api/auth.py:72-79`): Logs first line + `pgcode` without PII.
  - `_username_for(identity)` (`api/auth.py:88-95`): Maps email case-insensitively to `username`.
  - `_session_user_dict(user)` (`api/auth.py:138-169`): Builds session JSON (`id`, `name`, `name_missing`, `email`, `role` mapped via `WEB_ROLE`, `photo`, `onboarding_completed`, `onboarding`, `must_change_password`, `google_connected`, `google_email`, `has_password`, first-login gate flags).
  - `_sanitize_staff_onboarding(raw)` (`api/auth.py:172-189`): Sanitizes staff onboarding JSON fields.
  - `_json_body(request)` (`api/auth.py:340-345`): Safe JSON body parser.
  - `_google_callback_url(request)`, `_google_page_for_source(source)`, `_default_settings_url_for(user)`, `_append_query_preserving_hash(url, params)`, `_post_google_redirect_for(user)`, `_first_login_otp_cooldown(user)` (`api/auth.py:496-548, 888-899`).
- **Endpoints:**
  1. `csrf(request)` (`GET /api/auth/csrf/`, `@ensure_csrf_cookie`, `api/auth.py:82-85`): Ensures `csrftoken` cookie and calls `ensure_google_user_columns()`.
  2. `login_view(request)` (`POST /api/auth/login/`, `api/auth.py:98-135`): Validates email if `@` present, authenticates, logs in, resolves safe `next` URL via `resolve_post_login_redirect`, returns `redirect`, `role`, `must_change_password`.
  3. `session_view(request)` (`GET /api/auth/session/`, `api/auth.py:192-198`): Returns `401` if anonymous, else `{"user": _session_user_dict(user)}`.
  4. `update_profile_view(request)` (`PATCH/POST /api/auth/profile/`, `api/auth.py:201-270`): Updates `first_name`/`last_name`, `avatar_data` (preset `av-1..av-6` or `data:image/` <= 1,350,000 chars), and/or `onboarding_data`; syncs `TrainerProfile.phone`/`specialization` for trainers.
  5. `logout_view(request)` (`POST /api/auth/logout/`, `api/auth.py:273-276`): Logs out user.
  6. `change_password_view(request)` (`POST /api/auth/change-password/`, `api/auth.py:279-314`): Verifies current password, validates new password, clears `must_change_password`, calls `update_session_auth_hash`.
  7. `verify_password_view(request)` (`POST /api/auth/verify-password/`, `api/auth.py:317-337`): Step-1 password check without modifying DB (400 on wrong password).
  8. `forgot_password_view(request)` (`POST /api/auth/forgot-password/`, `api/auth.py:348-379`), `verify_reset_otp_view(request)` (`POST /api/auth/verify-reset-otp/`, `api/auth.py:382-390`), `reset_password_view(request)` (`POST /api/auth/reset-password/`, `api/auth.py:393-401`): 3-step password reset flow calling `apps.accounts.services`.
  9. `resend_otp_api_view(request)` (`POST /api/auth/resend-otp/`, `api/auth.py:404-493`): Resends `SIGNUP` or `PASSWORD_RESET` OTP with cooldown/rate-limit/delivery error mapping.
  10. `google_config_view(request)` (`GET /api/auth/google/config/`, `api/auth.py:551-564`): Returns `client_id`, `oauth_redirect_enabled`, `callback_url`, `scopes`.
  11. `google_auth_view(request)` (`POST /api/auth/google/`, `api/auth.py:567-618`): Verifies ID token or access token, calls `authenticate_google_member(claims)`, returns `link_required` or logs in user.
  12. `google_link_view(request)` (`POST /api/auth/google/link/`, `api/auth.py:621-651`): Calls `verify_and_link_google_account` and logs in user.
  13. `google_connect_view(request)` (`POST /api/auth/google/connect/`, `api/auth.py:654-691`) & `google_disconnect_view(request)` (`POST /api/auth/google/disconnect/`, `api/auth.py:694-710`): Settings Google connect/disconnect for signed-in active users.
  14. `set_password_view(request)` (`POST /api/auth/set-password/`, `api/auth.py:713-743`): Allows Google-only users (no usable password) to set an initial password.
  15. `google_oauth_login_view(request)` (`GET /api/auth/google/login/`, `api/auth.py:746-791`) & `google_oauth_callback_view(request)` (`GET /api/auth/google/callback/`, `api/auth.py:794-885`): Full OAuth2 authorization-code redirect flow supporting `source=login|join|connect|invite`.
  16. `onboarding_status_api_view`, `onboarding_otp_verify_api_view`, `onboarding_otp_resend_api_view`, `onboarding_consent_api_view` (`api/auth.py:902-1043`): JSON APIs for the first-login OTP & Terms/Privacy consent gate.
  17. `activity_log_view(request)` (`GET /api/auth/activity/`, `api/auth.py:1046-1057`): Returns `get_user_activity(user)` for active signed-in users.

---

## `api/join.py`
- **Purpose:** Public free trial sign-up endpoint (`POST /api/join/checkout/`).
- **Classes:**
  - `JoinThrottle(AnonRateThrottle)` (`api/join.py:18-20`): `rate = "10/hour"`.
  - `JoinCheckoutView(APIView)` (`api/join.py:23-41`): `permission_classes = [AllowAny]`, `authentication_classes = []`, `throttle_classes = [JoinThrottle]`. Calls `register_trial_member(name, email, password, phone)`, logs the user in (`login(request._request, profile.user, ...)`), and returns `{"status": "trial", "next_url": "/onboarding", "login_url": "..."}`.

---

## `api/member.py`
- **Purpose:** Member portal endpoints for profile, attendance, streak, payment history, self check-in, and deactivation requests.
- **Helpers:** `_current_plan_key(profile)` (`api/member.py:29-69`), `_clean_photo(value)` (`api/member.py:72-86`, JPEG magic bytes check `\xff\xd8\xff` and `<= 260_000` chars or `av-1..av-6`), `_sanitize_onboarding(raw)` (`api/member.py:89-108`).
- **Views:**
  - `MemberMeView` (`api/member.py:111-334`, `permission_classes = [TrialAllowedMemberAccess]`):
    - `PATCH /api/member/me/`: Updates `name`, `photo` (both `MemberProfile.photo_data` and `User.avatar_data`), `phone`, `address`, `onboarding`.
    - `GET /api/member/me/`: Returns `{user, membership, attendance, streak, weeklyVisits, payments}`. Computes Manila-local ISO-week visits, 90-day streak, `effective_status` (`TRIAL`, `PENDING`, `EXPIRED`, `EXPIRING_SOON` if `<=7` days, `ACTIVE`), and merges `Payment`, `PaymentClaim`, and `ManualPayment` rows into `payments`.
  - `MemberCheckInView` (`api/member.py:337-361`, `permission_classes = [MemberAccess]`): `POST /api/member/check-in/` calls `check_in_member(profile, recorded_by=request.user)`.
  - `MemberDeactivationRequestView` (`api/member.py:364-424`, `permission_classes = [TrialAllowedMemberAccess]`): `POST /api/member/deactivation-request/` checks `role == "MEMBER"`, validates optional `reason` (`<= 300` chars), notifies all active `OWNER`s and sends confirmation notification to member without deleting/deactivating the user yet.

---

## `api/claims.py`
- **Purpose:** Member-facing GCash payment submission & history (`GET/POST /api/member/claims/`).
- **Serializer `ClaimSubmitSerializer` (`api/claims.py:34-61`):** Strictly accepts only `{"plan", "reference_number", "proof_link"}`, normalizes 10–13 digit GCash reference, requires `https://drive.google.com/...` or `https://docs.google.com/...`.
- **`MemberClaimView` (`api/claims.py:77-141`, `permission_classes = [TrialAllowedMemberAccess]`):**
  - `GET`: Returns up to 50 claims belonging strictly to `request.user`'s `MemberProfile`.
  - `POST`: Checks `reference_in_use`, locks `MemberProfile`, enforces `MAX_PENDING_CLAIMS = 3`, creates `PaymentClaim` at `get_plan_price_centavos(plan)` (server-side price), and queues a `transaction.on_commit` notification (`"GCash payment received — pending review"`).

---

## `api/staff_claims.py`
- **Purpose:** Owner/Cashier review queue for GCash payment claims (`CanReviewClaims`).
- **Helpers:** `_plan_for_amount`, `_locked_claim`, `_claim_row` (`api/staff_claims.py:26-62`).
- **Views (`permission_classes = [CanReviewClaims]`):**
  - `StaffClaimListView` (`GET /api/staff/claims/?status=...`, `api/staff_claims.py:65-89`): Lists `pending_review` (default), `approved`, `rejected`, or `all` (limit 300).
  - `ClaimApproveView` (`POST /api/staff/claims/<pk>/approve/`, `api/staff_claims.py:92-135`): Inside `transaction.atomic()`, locks claim and member; if already `approved`, returns `{"status": "approved", "already_approved": True}` idempotently. Otherwise stacks `start = member.expiry_date` (if `>= today`) else `today`, calls `enroll_member(member, start, end, created_by=request.user)`, marks claim `approved` with `reviewed_by` and `reviewed_at`, and notifies member.
  - `ClaimRejectView` (`POST /api/staff/claims/<pk>/reject/`, `api/staff_claims.py:138-168`): Requires non-empty `reason` (`<= 500` chars), marks claim `rejected` without touching membership, and notifies member.

---

## `api/staff.py`
- **Purpose:** Staff endpoints for member CRUD/renewal/deactivation, attendance check-in/logs, desk payments & voiding, Owner financial reports, and Cashier shift overview.
- **Viewsets & Views:**
  - `StaffMemberViewSet` (`/api/staff/members/`, `api/staff.py:63-211`):
    - Permissions: `deactivate`/`reactivate` → `[IsActiveOwner()]`; `retrieve` → `[CanViewAttendance()]`; other actions → `[CanManageEnrollment()]`.
    - Supports `GET` list (`?q=`), `POST` create (with `DuplicatePhoneError` → `409 duplicate_phone` and optional immediate `renew_member`), `PATCH` update, `POST .../renew/`, `POST .../deactivate/`, `POST .../reactivate/`.
  - `StaffCheckInView` (`POST /api/staff/attendance/check-in/`, `CanViewAttendance`, `api/staff.py:214-233`): Calls `check_in_member`.
  - `StaffAttendanceView` (`GET /api/staff/attendance/?date=`, `CanViewAttendance`, `api/staff.py:236-255`): Lists `Attendance` for a Manila date.
  - `_combined_payment_rows(...)` (`api/staff.py:258-303`): Merges `ManualPayment` rows with historical `PAID` `billing.Payment` rows.
  - `StaffPaymentView` (`GET/POST /api/staff/payments/`, `CanManageEnrollment`, `api/staff.py:306-346`): Lists merged payments or calls `record_desk_payment`.
  - `StaffPaymentDetailView` (`GET /api/staff/payments/<pk>/`, `CanViewFinancials`, `api/staff.py:349-359`): Owner-only single desk payment read.
  - `StaffPaymentVoidView` (`POST /api/staff/payments/<pk>/void/`, `CanViewFinancials`, `api/staff.py:362-387`): Owner-only non-destructive voiding via `void_desk_payment`.
  - `StaffSummaryView` (`GET /api/staff/reports/summary/`, `CanViewFinancials`, `api/staff.py:390-404`): Owner-only `monthly_summary(year, month)`.
  - `StaffRevenueAnalyticsView` (`GET /api/staff/reports/revenue/`, `CanViewFinancials`, `api/staff.py:407-418`): Owner-only `revenue_analytics(...)`.
  - `StaffCashierOverviewView` (`GET /api/staff/cashier/overview/`, `CanManageEnrollment`, `api/staff.py:421-473`): Shift totals (`collected_today_centavos`, `by_method_centavos`, `checkins_today_count`, `renewals_due_count`, `recent_payments`) for Cashier & Owner.

---

## `api/cashiers.py`
- **Purpose:** Owner-only Cashier account lifecycle (`IsActiveOwner` — duplicated locally at `api/cashiers.py:31-41`).
- **Endpoints:**
  - `StaffCashierListView` (`GET/POST /api/staff/cashiers/`, `api/cashiers.py:113-224`): Lists all `CASHIER` users with `Active`/`Invite pending`/`Deactivated` status; creates new Cashier via `invite` (creates inactive user + 72h `StaffInvite` + emails link) or `temp_password` (creates active user with `must_change_password=True`).
  - `StaffCashierResendInviteView` (`POST /api/staff/cashiers/<pk>/resend-invite/`, `api/cashiers.py:227-269`): Revokes prior pending invites and sends a fresh 72h invite.
  - `StaffCashierDeactivateView` (`POST /api/staff/cashiers/<pk>/deactivate/`, `api/cashiers.py:272-295`): Sets `is_active=False` and revokes pending invites.

---

## `api/plans.py`
- **Purpose:** Live membership plan prices and custom GCash QR image endpoints.
- **Endpoints:**
  - `PublicPlanPricesView` (`GET /api/plans/`, `AllowAny`, `api/plans.py:40-46`): Returns `{plans: {daily, monthly, quarterly, annual}}`.
  - `StaffPlanPricesView` (`GET/PATCH /api/staff/plans/`, `IsActiveOwner`, `api/plans.py:49-64`): Owner reads/updates prices via `update_plan_prices`.
  - `PublicGcashQrView` (`GET /api/gcash-qr/`, `IsAuthenticated`, `api/plans.py:67-74`): Returns custom GCash QR data URL or `""`.
  - `StaffGcashQrView` (`GET/PATCH/DELETE /api/staff/gcash-qr/`, `IsActiveOwner`, `api/plans.py:77-99`): Owner reads, uploads, or resets custom GCash QR.

---

## `api/trainers.py`
- **Purpose:** Owner trainer management & assignments, Member trainer selection/requests, and Trainer Portal APIs (dashboard, members, attendance/QR check-in, announcements, schedule/sessions, notifications).
- **Permissions (`api/trainers.py:44-81`):** `IsOwner`, `IsMember`, `IsTrainerOrOwner` (all verify `is_authenticated`, `is_active`, and role).
- **Owner Endpoints:**
  - `StaffTrainerListView` (`GET/POST /api/staff/trainers/`): Lists trainers with load/status; creates trainer profile for existing user or provisions new Trainer via `invite` or `temp_password`.
  - `StaffTrainerCandidatesView` (`GET /api/staff/trainers/candidates/`): Trainer users lacking a `TrainerProfile`.
  - `StaffTrainerDetailView` (`PATCH /api/staff/trainers/<pk>/`): Updates specialization/bio/availability/phone/capacity/status/`is_active` and `account_active` (`User.is_active`, revoking pending invites on deactivation).
  - `StaffTrainerResendInviteView` (`POST /api/staff/trainers/<pk>/resend-invite/`): Re-issues 72h trainer invite.
  - `StaffMemberTrainerView` (`POST /api/staff/members/<pk>/trainer/`) & `StaffMemberTrainerRemoveView` (`POST /api/staff/members/<pk>/trainer/remove/`): Calls `services.assign_trainer` / `services.remove_trainer`.
  - `StaffTrainerRequestListView` (`GET /api/staff/trainer-requests/`) & `StaffTrainerRequestDecideView` (`POST /api/staff/trainer-requests/<pk>/decide/`).
- **Member Endpoints (`[IsMember, MemberAccess]`):**
  - `MemberTrainerView` (`GET /api/trainer/me/`): Current trainer, pending request, assignable options, and current trainer's active `TrainerSession`s.
  - `MemberTrainerRequestView` (`POST /api/trainer-requests/`) & `MemberTrainerRequestCancelView` (`POST /api/trainer-requests/<pk>/cancel/`).
- **Trainer Portal Endpoints (`[IsTrainerOrOwner]`):**
  - `TrainerProfileView` (`GET/PATCH /api/trainer/profile/`): Auto-creates `TrainerProfile` for `TRAINER` if missing; allows updating name, specialization, bio, availability, phone, status, and avatar photo.
  - `TrainerMembersView` (`GET /api/trainer/members/`) & `TrainerMemberDetailView` (`GET /api/trainer/members/<pk>/`): Assigned roster and individual member attendance logs (`OWNER` can inspect any member).
  - `TrainerDashboardView` (`GET /api/trainer/dashboard/`): Roster stats, capacity %, today's classes (`TrainerSession`), recent check-ins, announcements, unread notifications.
  - `TrainerAttendanceListView` (`GET /api/trainer/attendance/`): Daily check-in log (`?date=&filter=all|mine`) or aggregated analytics series (`?granularity=&from=&to=&member_id=`).
  - `TrainerCheckInView` (`POST /api/trainer/attendance/check-in/`): Accepts `member_id` or `qr_code` (`PROFIT:M2026xx`), calls `check_in_member`, and notifies the trainer.
  - `TrainerAnnouncementsView` (`GET /api/trainer/announcements/`): Published announcements for trainers + stats.
  - `TrainerScheduleView` (`GET/POST /api/trainer/schedule/` and `/api/trainer/schedule/note/`): Lists active sessions & roster; `POST` broadcasts a schedule update notification to assigned members (or one specific assigned member) and Owners.
  - `TrainerSessionListCreateView` (`GET/POST /api/trainer/schedule/sessions/`) & `TrainerSessionDetailView` (`PATCH/DELETE /api/trainer/schedule/sessions/<pk>/`): CRUD for weekly `TrainerSession` classes (owners can edit any; trainers can edit only their own), notifying Owners and assigned members on creation.
  - `TrainerNotificationListView`, `TrainerNotificationReadView`, `TrainerNotificationReadAllView`, `TrainerNotificationDeleteView`, `TrainerNotificationClearView` (`/api/trainer/notifications/*`).

---

## `api/announcements.py`
- **Purpose:** Member/Trainer announcement feed and Owner announcement CRUD/publish/archive.
- **Security Note (`api/announcements.py:20-45`):** `_effective_staff_user(request)` falls back to the first active `OWNER` user when `settings.DEBUG` is True and host is `localhost`/`127.0.0.1`! Also `IsOwner` checks `role in ("OWNER", "ADMIN") or is_superuser or is_staff` without checking `user.is_active`.
- **Schema Helper (`api/announcements.py:51-91`):** `_ensure_announcements_schema()` runs migrations or `ALTER TABLE` if `announcements_announcement` / `event_date` is missing.
- **Views:**
  - `MemberAnnouncementListView` (`GET /api/announcements/`, `[IsAuthenticated, MemberAccess]`): Returns `services.visible_to(request.user)`.
  - `StaffAnnouncementListView` (`GET/POST /api/staff/announcements/`, `[IsOwner]`): Lists with `?status=` & `?q=`, returns `{items, results, stats, counts}`; creates announcement via `services.create_announcement`.
  - `StaffAnnouncementDetailView` (`GET/PATCH/DELETE /api/staff/announcements/<pk>/`, `[IsOwner]`): Inspects, updates (`services.update`), or deletes (`services.delete_announcement`).
  - `StaffAnnouncementPublishView` (`POST .../publish/`, `[IsOwner]`) & `StaffAnnouncementArchiveView` (`POST .../archive/`, `[IsOwner]`).

---

## `api/notifications.py`
- **Purpose:** Shared notification endpoints for any authenticated active member/staff user.
- **Helper:** `build_notification_payload(user, *, limit=30, kind="", unread_only=False)` (`api/notifications.py:35-65`).
- **Views (`[IsAuthenticated, MemberAccess]`):**
  - `NotificationListView` (`GET /api/notifications/`), `NotificationReadView` (`POST .../read/`), `NotificationReadAllView` (`POST .../read-all/`), `NotificationDeleteView` (`DELETE /api/notifications/<pk>/`), `NotificationClearView` (`POST /api/notifications/clear/`).

---

## `api/tests_*.py`
- `api/tests_member_portal.py`: 13 tests covering `/api/member/me/`, trial/active/expired/expiring-soon states, payment history merging (`Payment`, `PaymentClaim`, `ManualPayment`), deactivation requests, and Owner member deactivate/reactivate.
- `api/tests_plans.py`: 3 tests covering public `/api/plans/` defaults, Owner price updates, and Cashier/Member 403.
- `api/tests_trainer_qr.py`: 4 tests covering Trainer QR check-in (`PROFIT:M2026xx`), Member 403, invalid QR 400, and expired member rejection.
