# `apps/accounts/` — Users, RBAC, OTP, Google Sign-In, Invites, Email & Activity Log

This app owns authentication, the custom `User` model and `Role` enum, single-sourced Role-Based Access Control (RBAC), email OTPs (signup, password reset, first login), Google OAuth/OIDC verification and account linking, staff invites, email backends, and per-user activity log aggregation.

---

## `apps/accounts/apps.py`
- **Purpose:** Django AppConfig (`AccountsConfig`, `name = "apps.accounts"`, `label = "accounts"`) (`apps/accounts/apps.py:4-6`).

---

## `apps/accounts/models.py`
- **Purpose:** Defines `Role`, `User`, `OTPPurpose`, `EmailOTP`, and `StaffInvite`.
- **Depends on:** `django.contrib.auth.models.AbstractUser`, `django.db.models`.
- **Used by:** Every app (`AUTH_USER_MODEL = "accounts.User"`).

### `Role(models.TextChoices)` (`apps/accounts/models.py:9-15`)
- Values: `OWNER` (`"Owner"`), `CASHIER` (`"Cashier"`), `TRAINER` (`"Personal Trainer"`), `MEMBER` (`"Member"`).

### `User(AbstractUser)` (`apps/accounts/models.py:18-49`)
- **Fields (in addition to `AbstractUser` fields):**
  - `role`: `CharField(max_length=20, choices=Role.choices, default=Role.MEMBER)`
  - `must_change_password`: `BooleanField(default=False)`
  - `google_sub`: `CharField(max_length=255, unique=True, null=True, blank=True)` — Google's immutable subject ID.
  - `google_email`: `EmailField(blank=True, default="")`
  - `google_linked_at`: `DateTimeField(null=True, blank=True)`
  - `needs_first_login_otp`: `BooleanField(default=False)`
  - `first_login_otp_verified_at`: `DateTimeField(null=True, blank=True)`
  - `needs_legal_consent`: `BooleanField(default=False)`
  - `tos_accepted_at`: `DateTimeField(null=True, blank=True)`
  - `privacy_accepted_at`: `DateTimeField(null=True, blank=True)`
  - `avatar_data`: `TextField(blank=True, default="")` — stored base64/data URL or preset avatar path.
  - `onboarding_data`: `JSONField(default=dict, blank=True)` — stores onboarding wizard completion/answers.
- **Property `requires_first_login_gate -> bool` (`apps/accounts/models.py:47-49`):** Returns `True` if `needs_first_login_otp` or `needs_legal_consent` is truthy.

### `OTPPurpose(models.TextChoices)` (`apps/accounts/models.py:52-57`)
- Values: `SIGNUP`, `PASSWORD_RESET`, `FIRST_LOGIN`.

### `EmailOTP(models.Model)` (`apps/accounts/models.py:60-109`)
- **Constants:** `MAX_ATTEMPTS = 5`, `TTL = 10 minutes`, `RESEND_COOLDOWN = 60 seconds`, `MAX_RESENDS_PER_WINDOW = 5`, `RESEND_WINDOW = 1 hour`.
- **Fields:** `user` (FK to `User`, `CASCADE`, `related_name="email_otps"`), `code_hash` (`CharField(128)`), `purpose` (`OTPPurpose`), `created_at`, `expires_at`, `attempts` (`PositiveSmallIntegerField`), `consumed_at` (nullable). Indexed on `["user", "purpose", "created_at"]`.
- **Methods:**
  - `is_expired(self, now)` (`apps/accounts/models.py:95-97`): `now >= self.expires_at`.
  - `is_consumed(self)` (`apps/accounts/models.py:99-101`): `self.consumed_at is not None`.
  - `is_usable(self, now)` (`apps/accounts/models.py:103-109`): Not expired, not consumed, and `attempts < MAX_ATTEMPTS`.

### `StaffInvite(models.Model)` (`apps/accounts/models.py:112-168`)
- **Constants:** `TTL = 72 hours`.
- **Fields:** `email`, `role`, `token_hash`, `invited_by` (FK `User`, `PROTECT`), `created_at`, `expires_at`, `used_at`, `revoked_at`, `accepted_user` (nullable FK `User`, `SET_NULL`).
- **Methods:**
  - `clean(self)` (`apps/accounts/models.py:142-152`): Raises `ValidationError` if `role` is not `CASHIER` or `TRAINER`.
  - `is_expired(self, now)` (`apps/accounts/models.py:154-156`): `now >= self.expires_at`.
  - `is_used(self)` (`apps/accounts/models.py:158-160`): `self.used_at is not None`.
  - `is_revoked(self)` (`apps/accounts/models.py:162-164`): `self.revoked_at is not None`.
  - `is_usable(self, now)` (`apps/accounts/models.py:166-168`): Not expired, not used, and not revoked.

---

## `apps/accounts/permissions.py`
- **Purpose:** Pure-Python RBAC policy functions returning `bool` over `(user, optional target)` with zero HTTP/DRF imports.
- **Depends on:** `Role` from `apps/accounts/models.py`.
- **Used by:** `apps/accounts/adapters.py`, `apps/accounts/services.py`, `apps/membership/views.py`, `apps/finance/views.py`.
- **Functions:**
  - `_is_authenticated(user) -> bool` (`apps/accounts/permissions.py:22-28`): Checks `user is not None and getattr(user, "is_authenticated", False)`. (**Note:** Does not check `user.is_active`; active status is checked by Django auth / views / middleware / API permission helpers.)
  - `can_view_financials(user) -> bool` (`apps/accounts/permissions.py:31-35`): True only for `Role.OWNER`.
  - `can_initiate_payment(user, member=None) -> bool` (`apps/accounts/permissions.py:38-53`): True for `OWNER`/`CASHIER`, or `MEMBER` when `member.user_id == user.pk`.
  - `can_manage_enrollment(user) -> bool` (`apps/accounts/permissions.py:56-60`): True for `OWNER`/`CASHIER`.
  - `can_view_attendance(user, member=None) -> bool` (`apps/accounts/permissions.py:63-74`): True for `OWNER`/`CASHIER`/`TRAINER`, or `MEMBER` when `member.user_id == user.pk`.
  - `can_edit_own_profile(user, target_user) -> bool` (`apps/accounts/permissions.py:77-81`): True only when `target_user == user`.
  - `can_manage_staff_invites(user) -> bool` (`apps/accounts/permissions.py:84-88`): True only for `Role.OWNER`.

---

## `apps/accounts/adapters.py`
- **Purpose:** Translates pure RBAC booleans from `permissions.py` into Django view redirects/403s and DRF permission classes.
- **Depends on:** `apps/accounts/permissions.py`, `rest_framework.permissions.BasePermission`.
- **Used by:** `apps/membership/views.py`, `apps/finance/views.py`, `api/staff.py`, `api/views.py`.
- **Functions & Classes:**
  - `role_required(checker)` (`apps/accounts/adapters.py:18-40`): View decorator. Redirects anonymous users to `settings.LOGIN_URL` with `?next=`, raises `PermissionDenied` (403) if `checker(user)` is False.
  - `CanViewFinancials(BasePermission)` (`apps/accounts/adapters.py:43-50`): Delegates `has_permission` & `has_object_permission` to `can_view_financials(request.user)`.
  - `CanManageEnrollment(BasePermission)` (`apps/accounts/adapters.py:53-60`): Delegates to `can_manage_enrollment(request.user)`.
  - `CanViewAttendance(BasePermission)` (`apps/accounts/adapters.py:63-74`): `has_permission` calls `can_view_attendance(request.user)`; `has_object_permission` passes `obj` as `member` to `can_view_attendance(request.user, obj)`.

---

## `apps/accounts/middleware.py`
- **Purpose:** Enforces the first-login OTP verification and Terms/Privacy consent gate server-side before allowing access to dashboards or data APIs.
- **Depends on:** `django.http.JsonResponse`, `django.shortcuts.redirect`.
- **Used by:** `MIDDLEWARE` in `profit/settings.py:105`.

### `FirstLoginOnboardingGateMiddleware` (`apps/accounts/middleware.py:34-55`)
- `__init__(self, get_response)` (`apps/accounts/middleware.py:37-38`)
- `__call__(self, request)` (`apps/accounts/middleware.py:40-55`):
  - If `request.user` is authenticated and `user.requires_first_login_gate` is True, and the path is not in `_EXEMPT_EXACT` (`/accounts/logout/`, `/api/auth/logout/`, `/api/auth/csrf/`, `/api/auth/session/`, `/api/auth/google/config/`, public pages) and does not start with `_EXEMPT_PREFIXES` (`/accounts/onboarding/`, `/api/auth/onboarding/`, `/static/`, `/icons/`):
    - For `/api/*` requests: returns HTTP `403` JSON `{"detail": ..., "code": "onboarding_required", "redirect": "/accounts/onboarding/"}`.
    - For page requests: redirects (`302`) to `"/accounts/onboarding/"`.

---

## `apps/accounts/validators.py`
- **Purpose:** Validates real email addresses (especially Gmail) against typos, disposable domains, and obviously fake usernames.
- **Depends on:** `django.core.validators.validate_email`.
- **Used by:** `apps/accounts/forms.py`, `apps/accounts/google_auth.py`, `api/join.py`, `api/auth.py`.

#### `validate_real_email(email: str) -> str` (`apps/accounts/validators.py:72-97`)
- **What it does:** Strips/lowercases email, runs Django's `validate_email`, rejects common Gmail typo domains (`_GMAIL_TYPO_DOMAINS`), rejects known disposable domains (`_DISPOSABLE_DOMAINS`), and for `gmail.com`/`googlemail.com` enforces 6–30 char base username (ignoring `+tag`), letters/numbers/single dots only, at least one letter, and not in `_FAKE_GMAIL_USERNAMES`.
- **Returns:** Normalized lowercase email string; raises `ValidationError` on failure.

---

## `apps/accounts/services.py`
- **Purpose:** Core business logic for member OTP signup, first-login OTP, legal consent, password reset, and staff invite creation/acceptance.
- **Depends on:** `apps/accounts/emails.py`, `apps/accounts/models.py`, `apps/accounts/permissions.py`, Django password hashers/validators.
- **Used by:** `apps/accounts/views.py`, `api/auth.py`, `api/trainers.py`, `api/cashiers.py`, management command `invite_staff.py`.

### Exceptions & Dataclasses (`apps/accounts/services.py:41-94`)
- `EmailDeliveryError`, `OTPCooldownError(retry_after)`, `OTPRateLimitError(retry_after)`, `InvalidInviteError`, `InviteEmailMismatchError`, `InviteGoogleInUseError`.
- `RegisterResult(pending_user_id, decoy=False, delivery_failed=False)`
- `VerifyResult(ok, reason)`

### Functions in `apps/accounts/services.py`
1. `role_home_url(user)` (`apps/accounts/services.py:33-38`): Always returns `"/dashboard"`.
2. `ensure_otp_schema()` (`apps/accounts/services.py:99-120`): On PostgreSQL, checks `information_schema.tables` for `accounts_emailotp` once per process and runs `call_command("migrate", "accounts", interactive=False)` if absent.
3. `_issue_and_send_otp(user, purpose, send_fn) -> str` (`apps/accounts/services.py:123-151`): Saves IDs of existing unexpired unconsumed OTPs, calls `issue_otp(user, purpose)`, calls `send_fn(user, code)`. If `EmailDeliveryError` occurs, deletes the newly created OTP and restores `consumed_at=None` on prior OTPs inside `transaction.atomic()`, then re-raises.
4. `normalize_email(email: str) -> str` (`apps/accounts/services.py:154-156`): `email.strip().lower()`.
5. `register_member(email: str, password: str) -> RegisterResult` (`apps/accounts/services.py:162-215`): Legacy/Django-view email OTP signup. Validates email & password, creates inactive `MEMBER` user (or re-issues OTP to existing inactive user, or returns `decoy=True` if already active to prevent account enumeration), and emails `SIGNUP` OTP.
6. `issue_otp(user, purpose) -> str` (`apps/accounts/services.py:218-276`): Enforces 60s `RESEND_COOLDOWN` and 5-per-hour `RESEND_WINDOW`, generates a 6-digit random code via `secrets.randbelow(1_000_000)`, consumes prior active OTPs of the same purpose, and stores the Argon2/Django-hashed `code_hash` with 10-min expiry.
7. `verify_otp(user, code) -> VerifyResult` (`apps/accounts/services.py:279-315`): Locks latest `SIGNUP` OTP with `select_for_update()`, checks consumed/expired/attempt-cap (`MAX_ATTEMPTS=5`), verifies `check_password(code, row.code_hash)`, marks OTP consumed and activates `user.is_active = True` on match, or increments `attempts`.
8. `resend_otp(user)` (`apps/accounts/services.py:318-325`): Calls `_issue_and_send_otp(user, OTPPurpose.SIGNUP, send_otp_email)`.
9. `issue_first_login_otp(user, *, force_resend=False)` (`apps/accounts/services.py:328-346`): Reuses an existing usable `FIRST_LOGIN` OTP unless `force_resend=True`; otherwise issues and emails a new one.
10. `verify_first_login_otp(user, code) -> VerifyResult` (`apps/accounts/services.py:349-382`): Verifies `FIRST_LOGIN` OTP; on success clears `user.needs_first_login_otp = False` and sets `first_login_otp_verified_at`.
11. `resend_first_login_otp(user)` (`apps/accounts/services.py:385-387`): Calls `issue_first_login_otp(user, force_resend=True)`.
12. `record_legal_consent(user) -> None` (`apps/accounts/services.py:390-396`): Sets `tos_accepted_at`, `privacy_accepted_at`, and clears `needs_legal_consent = False`.
13. `_find_active_user_by_email(email: str)` (`apps/accounts/services.py:399-406`): Queries active `User` matching `email__iexact` or `username__iexact`.
14. `resend_password_reset_otp(email: str)` (`apps/accounts/services.py:409-426`): Anti-enumeration no-op if no active user; otherwise sends `PASSWORD_RESET` OTP via `send_reset_email`.
15. `request_password_reset(email) -> int` (`apps/accounts/services.py:432-453`): Sends `PASSWORD_RESET` OTP if active user exists, returning cooldown seconds (returns `60` silently for unknown emails).
16. `verify_password_reset_otp(email, code) -> tuple[bool, str]` (`apps/accounts/services.py:456-485`): Checks `PASSWORD_RESET` OTP *without* consuming it (increments attempts on mismatch) so the multi-step UI can advance to the password-change step.
17. `reset_password(email, code, new_password) -> tuple[bool, str]` (`apps/accounts/services.py:488-518`): Verifies `PASSWORD_RESET` OTP, runs `validate_password`, consumes OTP, and saves new password.
18. `create_staff_invite(*, owner, email, role) -> tuple[StaffInvite, str]` (`apps/accounts/services.py:524-545`): Enforces `can_manage_staff_invites(owner)`, restricts `role` to `CASHIER`/`TRAINER`, generates 32-byte `secrets.token_urlsafe`, stores `token_hash` with 72h TTL.
19. `get_valid_staff_invite(*, raw_token, invite_id, lock=False) -> StaffInvite` (`apps/accounts/services.py:548-561`): Validates invite exists, `is_usable(now)`, and `check_password(raw_token, invite.token_hash)`.
20. `accept_invite(*, raw_token, invite_id, password) -> User` (`apps/accounts/services.py:564-598`): Inside `transaction.atomic()`, validates invite, creates or activates pending pre-created staff user with `invite.role`, validates/sets password, clears `must_change_password`, marks `invite.used_at` and `accepted_user`.
21. `accept_invite_with_google(*, raw_token, invite_id, claims) -> User` (`apps/accounts/services.py:601-654`): Validates invite, ensures `claims.email == invite.email`, ensures `claims.sub` is unused by another user, activates/creates staff user with unusable password, links Google fields, sets `needs_first_login_otp` / `needs_legal_consent` if unset, and marks invite used.

---

## `apps/accounts/google_auth.py`
- **Purpose:** Cryptographic Google OIDC ID token verification (pure-stdlib RS256 against Google JWKS), OAuth access token / code exchange, Google login for linked accounts, Member Google registration/trial creation, password-verified account linking, and connect/disconnect in Settings.
- **Depends on:** `apps/membership/models.MemberProfile`, `apps/membership/services` (`_split_name`, `start_trial`), `apps/accounts/validators.validate_real_email`, `urllib.request`, `TimestampSigner`.
- **Used by:** `api/auth.py`, `apps/accounts/views.py`, `profit/views.py`.

### Classes & Functions in `apps/accounts/google_auth.py`
- `ensure_google_user_columns()` (`apps/accounts/google_auth.py:71-165`): Idempotent PostgreSQL schema safeguard running `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` for newer `accounts_user`, `accounts_staffinvite`, and `membership_memberprofile` columns once per process (`_schema_checked`).
- `GoogleAuthError`, `GoogleClaims`, `GoogleAuthOutcome` (`apps/accounts/google_auth.py:168-197`).
- `_b64url_decode`, `_fetch_google_jwks`, `_index_jwks`, `_get_jwk`, `_verify_rs256_signature` (`apps/accounts/google_auth.py:200-293`): Downloads and caches Google's RSA public keys (1h TTL) and verifies JWT RS256 signatures using modular exponentiation (`pow(sig_int, e_int, n_int)`) and constant-time `hmac.compare_digest` over PKCS#1 v1.5 SHA-256 DigestInfo.
- `_validate_google_email(raw_email, email_verified)` (`apps/accounts/google_auth.py:296-311`): Requires `email_verified is True`, runs `validate_real_email`, checks length `<= 150`.
- `verify_google_id_token(token, *, client_id=None, jwks_fetcher=None, now_ts=None) -> GoogleClaims` (`apps/accounts/google_auth.py:314-395`): Verifies JWT format, `alg=="RS256"`, `kid`, signature, `iss`, `aud`, `azp`, `exp`, `nbf`, `iat`, `sub`, and email.
- `_google_get_json`, `verify_google_access_token(access_token, ...)` (`apps/accounts/google_auth.py:398-462`): Verifies OAuth2 access token via Google `tokeninfo` (`aud`/`azp`, `expires_in > 0`) and fetches `userinfo`.
- `exchange_google_code(code, *, redirect_uri, ...)` (`apps/accounts/google_auth.py:465-515`): Exchanges OAuth2 authorization code at `GOOGLE_TOKEN_URL` using `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`, then calls `verify_google_id_token`.
- `_assert_member_eligible(user)` (`apps/accounts/google_auth.py:518-530`): Blocks staff/superusers from auto-linking by email (`403 not_linked`) and inactive members (`403 account_disabled`).
- `_apply_first_login_gate_flags(user)` (`apps/accounts/google_auth.py:533-543`): Sets `needs_first_login_otp` / `needs_legal_consent` if timestamps are missing.
- `_issue_link_token(user, sub)` (`apps/accounts/google_auth.py:546-548`): Returns 10-minute signed `TimestampSigner` token for password-verified linking.
- `_ensure_google_member_trial(user)` (`apps/accounts/google_auth.py:551-566`): Creates `MemberProfile` if missing and calls `start_trial(profile)` for never-enrolled accounts.
- `authenticate_google_login(claims) -> GoogleAuthOutcome` (`apps/accounts/google_auth.py:569-590`): Logs in any active user (`OWNER`, `CASHIER`, `TRAINER`, `MEMBER`) whose `google_sub` already matches `claims.sub`. Updates `google_email` if changed; for `MEMBER`, ensures trial and gate flags.
- `authenticate_google_member(claims) -> GoogleAuthOutcome` (`apps/accounts/google_auth.py:593-661`): If `google_sub` matches, delegates to `authenticate_google_login`. If email matches an existing Member without `google_sub`, returns `status="link_required"` with `link_token` (requiring password verification). If new user, creates active `MEMBER` with unusable password, `needs_first_login_otp=True`, `needs_legal_consent=True`, and starts 7-day trial.
- `verify_and_link_google_account(link_token, password) -> User` (`apps/accounts/google_auth.py:664-702`): Verifies signed `link_token` (max age 600s) and ProFit password, links `google_sub`, ensures `MemberProfile`, applies gate flags.
- `connect_google_account(user, claims) -> User` (`apps/accounts/google_auth.py:705-736`): Links Google account to an already-signed-in active user (any role) in Settings.
- `disconnect_google_account(user) -> User` (`apps/accounts/google_auth.py:739-760`): Clears `google_sub`/`google_email`/`google_linked_at`, refusing (`400 lockout_prevented`) if the user has no usable password.

---

## `apps/accounts/email_backends.py` & `apps/accounts/emails.py`
- **`email_backends.py`:**
  - `select_email_backend(resend_api_key, debug, *, smtp_user="", smtp_password="")` (`apps/accounts/email_backends.py:30-55`): Picks `ResendEmailBackend` if `RESEND_API_KEY` is set, else `SMTPEmailBackend` if SMTP creds exist, else console backend in `DEBUG=True`, else raises `ImproperlyConfigured`.
  - `SMTPEmailBackend.send_messages(self, email_messages)` (`apps/accounts/email_backends.py:58-86`): Aligns `from_email` to `EMAIL_HOST_USER` (preserving `reply_to`), wraps Django's SMTP backend, converts transport errors into `EmailDeliveryError`.
  - `ResendEmailBackend` (`apps/accounts/email_backends.py:89-193`): Sends via `https://api.resend.com/emails` using stdlib `urllib.request`. Retries once with `RESEND_SANDBOX_FROM` on HTTP 403/422 if a custom domain isn't verified yet, and falls back to `SMTPEmailBackend` if configured and Resend fails.
- **`emails.py`:**
  - `_reply_to_list()`, `_code_email_html(...)`, `_send_transactional(...)` (`apps/accounts/emails.py:26-84`): Builds branded HTML + plain-text emails with `Auto-Submitted: auto-generated` and `X-Auto-Response-Suppress: All` headers.
  - `send_otp_email(user, code)` (`apps/accounts/emails.py:87-106`), `send_invite_email(invite, raw_token, accept_url)` (`apps/accounts/emails.py:109-179`), `send_reset_email(user, code)` (`apps/accounts/emails.py:182-201`).

---

## `apps/accounts/forms.py`, `views.py`, `urls.py`, `admin.py`
- **`forms.py`:** `SignupForm` (uses `validate_real_email`), `LoginForm`, `VerifyForm` (6 ASCII digits), `AcceptInviteForm` (password + confirm), `OnboardingConsentForm` (`accept_terms` + `accept_privacy`).
- **`views.py` & `urls.py` (`/accounts/*`):**
  - `signup_view`, `verify_view`, `resend_otp_view` — Django template-based OTP signup funnel (`templates/accounts/signup.html`, `verify.html`, `_resend_status.html`).
  - `login_view`, `logout_view` — Django session login/logout views (`templates/accounts/login.html`).
  - `onboarding_gate_view`, `onboarding_otp_view`, `onboarding_otp_resend_view`, `onboarding_consent_view` — First-login Step 1 (email OTP) and Step 2 (Terms & Privacy consent) pages (`templates/accounts/onboarding_otp.html`, `onboarding_consent.html`).
  - `accept_invite_view`, `accept_invite_google_view`, `accept_invite_google_start_view` — Staff invite acceptance via password or Google email match (`templates/accounts/accept_invite.html`).
- **`admin.py`:** Registers `UserAdmin` (exposing `role`), read-only `EmailOTPAdmin` (excludes `code_hash`), and read-only `StaffInviteAdmin` (excludes `token_hash`).

---

## `apps/accounts/activity.py`
- **Purpose:** Builds the per-user Settings Activity Log timeline by querying existing ORM tables rather than maintaining a separate audit table.
- **Depends on:** `Announcement`, `PaymentClaim`, `Attendance`, `Enrollment`, `Notification`, `TrainerRequest`, `TrainerSession`, `has_trainer_session_table`.
- **Used by:** `api/auth.py` (`ActivityLogView`).
- **Functions:** `_iso(dt)`, `_person_label(user, fallback="Member")`, `_add_item(...)`, and `get_user_activity(user, *, limit=60) -> dict` (`apps/accounts/activity.py:47-353`). Queries user security timestamps (`last_login`, `google_linked_at`, `first_login_otp_verified_at`, `tos_accepted_at`, `date_joined`), role-specific actions (`OWNER`/`CASHIER`: enrollments, claim reviews, staff check-ins, announcements; `TRAINER`: check-ins, scheduled classes; `MEMBER`: check-ins, claims, enrollments, trainer requests), and `Notification` updates, returning `{counts, today, items}` sorted newest-first.

---

## Management Commands & Migrations & Tests
- **`management/commands/invite_staff.py`:** `Command` (`--owner`, `--email`, `--role`) creating and emailing a staff invite via `create_staff_invite` and `send_invite_email`.
- **`management/commands/seed_demo_accounts.py`:** `Command` (`DEBUG=True` guard) seeding 19 demo users (`DEMO_PASSWORD = "demo-pass-123"`), `MemberProfile`s, `TrainerProfile`, `TrainerAssignment`s, `Attendance`, and `ManualPayment`s.
- **Migrations (`apps/accounts/migrations/`):**
  - `0001_initial.py`: Initial `User(AbstractUser)` with `role`.
  - `0002_emailotp_staffinvite.py`: Creates `StaffInvite` and `EmailOTP` with composite index.
  - `0003_emailotp_password_reset.py`: Adds `PASSWORD_RESET` choice to `EmailOTP.purpose`.
  - `0004_user_must_change_password.py`: Adds `User.must_change_password`.
  - `0005_user_google_linked_at_user_google_sub.py`: Adds `User.google_linked_at` and unique `User.google_sub`.
  - `0006_user_avatar_data.py`: Adds `User.avatar_data`.
  - `0007_user_onboarding_data.py`: Adds `User.onboarding_data`.
  - `0008_google_onboarding_and_invite_revoke.py`: Adds `StaffInvite.revoked_at`, `User.google_email`, first-login OTP/consent fields, and `FIRST_LOGIN` OTP purpose.
- **Tests (`apps/accounts/tests/`):** 15 test modules covering activity log, password change, email backend/Resend/SMTP fallback, Google Sign-In/RS256/OAuth, first-login gate & invites, invite command/service, login/redirects, password reset, RBAC matrix & DRF/view adapters, CSRF/session auth, 3-day session lifetime, OTP signup, password verification, and web session APIs.
