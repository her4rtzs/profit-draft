# Core Config, Entry Points, and `profit/`

This note covers the project root configuration (`manage.py`, `vercel.json`, `pyproject.toml`, `requirements.txt`, `.env.example`, `.python-version`), the Vercel entry point (`api/index.py`), and the core Django project package (`profit/`).

---

## Root Project & Deployment Files

### `manage.py`
- **Purpose:** Django's command-line helper used locally to run tests, check configuration, create/apply migrations, and collect static files.
- **Depends on:** `profit/settings.py` (via `DJANGO_SETTINGS_MODULE`), `django.core.management.execute_from_command_line`.
- **Used by:** Developers running `python manage.py <command>` from the terminal.

#### `main()` (`manage.py:7-18`)
- **What it does:** Sets the default `DJANGO_SETTINGS_MODULE` environment variable to `"profit.settings"` and passes command-line arguments (`sys.argv`) to Django's command runner.
- **Inputs:** Command-line arguments (`sys.argv`).
- **Outputs:** None (executes the chosen Django subcommand).
- **Side effects:** Sets `DJANGO_SETTINGS_MODULE` in `os.environ`; raises `ImportError` with a virtual-environment reminder if Django cannot be imported.
- **Calls / Called from:** Calls `django.core.management.execute_from_command_line`; called when running `python manage.py ...` (`manage.py:21-22`).

---

### `vercel.json`
- **Purpose:** Configures Vercel's build command, Python serverless function packaging, output folder, and URL routing.
- **Depends on:** `static/src/package.json` (npm build), `manage.py collectstatic`, `api/index.py`.
- **Used by:** Vercel deployment pipeline.
- **Key settings (`vercel.json:1-15`):**
  - `buildCommand`: Installs npm packages in `static/src`, runs `npm --prefix static/src run build` to compile Tailwind CSS, then runs `python manage.py collectstatic --noinput` to gather static files into `staticfiles/`.
  - `functions["api/index.py"].excludeFiles`: Strips `.venv/`, `node_modules/`, `.git/`, `.agents/`, `.ruff_cache/`, `*.pyc`, and `__pycache__/` from the serverless bundle so it stays under Vercel's size limit.
  - `rewrites`: Routes **all** incoming HTTP paths (`"/(.*)"`) to `"/api"` (handled by `api/index.py`), meaning Django + WhiteNoise serves every page, API endpoint, and static file.
  - `outputDirectory`: `"staticfiles"`.

---

### `pyproject.toml` and `requirements.txt` and `.python-version`
- **Purpose:** Declares the Python version and exact Python packages required by the backend.
- **Used by:** Local virtual environments (`pip install -r requirements.txt`) and Vercel's `uv` Python builder (`pyproject.toml`).
- **Contents:**
  - `.python-version:1`: `3.13`.
  - `pyproject.toml:1-14`: `requires-python = ">=3.12"` and dependencies matching `requirements.txt`.
  - `requirements.txt:1-7`: `Django==5.1.4`, `djangorestframework==3.15.2`, `django-environ==0.11.2`, `psycopg[binary]>=3.2.10`, `whitenoise==6.8.2`, `argon2-cffi==23.1.0`, `django-components==0.100`.
  - **Notable omission:** `ruff` is mentioned in `AGENTS.md` and `README.md`, but is not listed in `requirements.txt` or `pyproject.toml`.

---

### `.env.example`
- **Purpose:** Documents the environment variable **names** (with blank values or non-secret defaults) expected by `profit/settings.py`.
- **Used by:** Developers copying `.env.example` to `.env` locally, and configuring Vercel environment variables.
- **Variables listed (`.env.example:1-36`):**
  - `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `DATABASE_URL`
  - `SUPABASE_URL`, `SUPABASE_KEY` (noted as deferred Storage integration)
  - `PAYMONGO_SECRET_KEY`, `PAYMONGO_WEBHOOK_SECRET` (**Stale:** PayMongo was removed in Phase 4.6, and `profit/settings.py` no longer reads these)
  - `RESEND_API_KEY`, `DEFAULT_FROM_EMAIL`, `SITE_BASE_URL`
  - **Omitted from `.env.example`:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `EMAIL_USE_TLS`, `EMAIL_USE_SSL`, `CSRF_TRUSTED_ORIGINS`, `VERCEL_URL` (all read in `profit/settings.py`).

---

## Vercel Serverless Entry Point

### `api/index.py`
- **Purpose:** Entry point imported by Vercel's `@vercel/python` runtime; exposes the WSGI application (`app`) and performs a cold-start database check/patch. (WSGI is the standard Python interface that connects a web server to a Django application.)
- **Depends on:** `profit/wsgi.py`, `apps/accounts/google_auth.py`, `apps/accounts/management/commands/seed_demo_accounts.py`, Django ORM/database connection.
- **Used by:** Vercel serverless runtime (`vercel.json:4`).
- **Module-level export (`api/index.py:10`):** Imports `profit.wsgi.application` as `app`.

#### `_ensure_pending_migrations()` (`api/index.py:13-121`)
- **What it does:** Runs automatically on import (`api/index.py:121`). On non-SQLite databases (PostgreSQL), inspects table columns across `accounts_user`, `trainers_trainerprofile`, `membership_memberprofile`, `finance_manualpayment`, and `billing_paymentclaim`. If expected columns/tables are missing, tries `call_command("migrate", interactive=False, verbosity=0)`, falling back to raw `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` statements if migration fails. Afterwards, calls `ensure_google_user_columns()` and ensures the demo cashier user (`joyce.cashier@gmail.com` / username `cashier`) exists, is active, has role `CASHIER`, and has a usable password set to `DEMO_PASSWORD`.
- **Inputs:** None.
- **Outputs:** None.
- **Side effects:**
  - **Database schema writes** on production cold start if columns are missing (`migrate` or `ALTER TABLE`).
  - **Database row writes:** Creates or reactivates the demo cashier user with a hardcoded demo password (`DEMO_PASSWORD`) on non-SQLite cold starts!
  - Swallows all exceptions silently (`except Exception: pass` at `api/index.py:117-118`).
- **Calls / Called from:** Calls `django.core.management.call_command`, `connection.introspection`, `ensure_google_user_columns()`, `User.objects.get_or_create`. Called automatically at module import (`api/index.py:121`).
- **Risk note:** Contradicts `AGENTS.md` / `Architecture.md` rules ("no raw SQL in app code", "never run commands that change schema/data automatically in serverless runtime", and auto-provisioning a demo cashier account with a known password in production).

---

## `profit/` Package

### `profit/__init__.py`
- **Purpose:** Marks `profit/` as a Python package. Empty (`0` lines).

### `profit/wsgi.py`
- **Purpose:** Exposes the WSGI `application` object used by synchronous Python web servers and Vercel (`api/index.py`).
- **Depends on:** `profit/settings.py`, `django.core.wsgi.get_wsgi_application`.
- **Code (`profit/wsgi.py:1-14`):** Sets `DJANGO_SETTINGS_MODULE` to `"profit.settings"` and calls `get_wsgi_application()`.

### `profit/asgi.py`
- **Purpose:** Exposes the ASGI `application` object for asynchronous Python servers (unused in Vercel deployment, included in standard Django scaffold).
- **Depends on:** `profit/settings.py`, `django.core.asgi.get_asgi_application`.
- **Code (`profit/asgi.py:1-13`):** Sets `DJANGO_SETTINGS_MODULE` to `"profit.settings"` and calls `get_asgi_application()`.

### `profit/settings.py`
- **Purpose:** Central Django configuration driven by environment variables (`django-environ`).
- **Depends on:** `.env` (optional), `profit/checks.py`, `apps/accounts/email_backends.py`.
- **Used by:** Every Django command, WSGI/ASGI entry, and test.
- **Key sections & behavior:**
  - **Environment & fail-fast hosts (`profit/settings.py:26-75`):** Reads `.env` if present. `SECRET_KEY` defaults to `"dev-insecure-key-not-for-production"`. `DEBUG` defaults to `False`. If `ALLOWED_HOSTS` is unset and `DEBUG=False`, raises `ImproperlyConfigured` immediately. When `DEBUG=True`, ensures `localhost`, `127.0.0.1`, `testserver` are allowed. Appends `VERCEL_URL` if set, and when `DEBUG=False` appends `functionalfitnessgym.site`, `www.functionalfitnessgym.site`, `.functionalfitnessgym.site`, and `.vercel.app`. Sets `CSRF_TRUSTED_ORIGINS` to those HTTPS origins by default.
  - **Installed apps (`profit/settings.py:79-95`):** Standard Django apps (`admin`, `auth`, `contenttypes`, `sessions`, `messages`, `staticfiles`), `rest_framework`, `django_components`, and the 7 local apps (`accounts`, `membership`, `billing`, `finance`, `notifications`, `announcements`, `trainers`).
  - **Middleware (`profit/settings.py:97-108`):** `SecurityMiddleware` → `ProtectedWhiteNoiseMiddleware` → `SessionMiddleware` → `CommonMiddleware` → `CsrfViewMiddleware` → `AuthenticationMiddleware` → `FirstLoginOnboardingGateMiddleware` → `MessageMiddleware` → `XFrameOptionsMiddleware`.
  - **Templates (`profit/settings.py:112-132`):** Configures `templates/` directory and explicit loaders (`filesystem`, `app_directories`, `django_components.template_loader.Loader`) with `APP_DIRS` omitted/disabled as required by `django-components`.
  - **Database (`profit/settings.py:139-174`):** Reads `DATABASE_URL` via `env.db_url`, falling back to SQLite (`db.sqlite3`). During `collectstatic`, forces an in-memory SQLite DB so `psycopg` is not needed during Vercel build. Unconditionally sets `DISABLE_SERVER_SIDE_CURSORS = True` and `CONN_MAX_AGE = 0` for Supabase transaction-mode pooler safety. Logs a warning in production if a PostgreSQL DB uses port `5432` instead of `6543`.
  - **Auth & Sessions (`profit/settings.py:177-200`):** Sets `AUTH_USER_MODEL = "accounts.User"`, `LOGIN_URL = "/accounts/login/"`, DB-backed sessions lasting 3 days (`SESSION_COOKIE_AGE = 259200`), `HttpOnly` cookie, `SameSite = "Lax"`, and standard 4 Django password validators. (Argon2 is available via `argon2-cffi` if configured, though note `PASSWORD_HASHERS` is left at Django's default — wait: in Django 5.1 default `PASSWORD_HASHERS` puts `PBKDF2PasswordHasher` *first*, not `Argon2PasswordHasher`, despite comment at `profit/settings.py:201`!)
  - **Email (`profit/settings.py:209-229`):** Calls `select_email_backend(RESEND_API_KEY, DEBUG, smtp_user=EMAIL_HOST_USER, smtp_password=EMAIL_HOST_PASSWORD)` to pick Resend HTTP, SMTP, or console backend (failing fast in non-debug if no delivery key/SMTP credentials exist). Sets `DEFAULT_FROM_EMAIL` (`"ProFit <noreply@functionalfitnessgym.site>"`) and `SITE_BASE_URL`.
  - **Google OAuth (`profit/settings.py:233-238`):** Sets `GOOGLE_CLIENT_ID` (has a hardcoded default public client ID), `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL`.
  - **Timezone (`profit/settings.py:242-245`):** `TIME_ZONE = "Asia/Manila"`, `USE_TZ = True`.
  - **Static & WhiteNoise (`profit/settings.py:249-294`):** `STATICFILES_DIRS` includes `static/dist`, `static/vendor`, `("icons", static/icons)`, and `("js", static/js)`. Uses `CompressedManifestStaticFilesStorage`. Sets `WHITENOISE_ROOT = BASE_DIR / "web"`, `WHITENOISE_INDEX_FILE = False` (so `/` goes to Django `views.home`), and `WHITENOISE_MIMETYPES = {".webmanifest": "application/manifest+json"}`.
  - **Security (`profit/settings.py:270-285`):** When `DEBUG=False`, enables HTTPS redirect, secure session/CSRF cookies, 1-year HSTS, and `HTTP_X_FORWARDED_PROTO` proxy header. Sets `SECURE_CROSS_ORIGIN_OPENER_POLICY = "same-origin-allow-popups"` for Google OAuth popups.
  - **DRF & Components & Logging (`profit/settings.py:299-346`):** DRF uses `SessionAuthentication` and `IsAuthenticated` by default. `COMPONENTS` disables `autodiscover` and registers `components.button.button` and `components.icon.icon`. Console logging at `INFO` level.

---

### `profit/checks.py`
- **Purpose:** Registers a custom Django system check that ensures Tailwind compiled CSS (`static/dist/app.css`) exists before `collectstatic` finishes a deploy build.
- **Depends on:** `django.contrib.staticfiles.finders`, `django.core.checks`.
- **Used by:** Imported as `_deploy_checks` in `profit/settings.py:20`.

#### `app_css_built_check(app_configs, **kwargs)` (`profit/checks.py:18-36`)
- **What it does:** Checks if `"collectstatic"` is in `sys.argv`. If not, returns `[]` immediately so local `check` and `test` pass without a build. During `collectstatic`, looks up `"app.css"` via `finders.find("app.css")` and returns an `Error` (`id="profit.E001"`) if the file is missing or empty.
- **Inputs:** `app_configs`, `**kwargs` (standard Django check signature).
- **Outputs:** List of `django.core.checks.Error` objects (empty list on success).
- **Side effects:** None (read-only filesystem check).

---

### `profit/middleware.py`
- **Purpose:** Prevents WhiteNoise from serving raw `.html` files in `web/` directly, forcing them through Django's RBAC views instead.
- **Depends on:** `whitenoise.middleware.WhiteNoiseMiddleware`.
- **Used by:** `MIDDLEWARE` in `profit/settings.py:100`.

#### `ProtectedWhiteNoiseMiddleware` (`profit/middleware.py:6-16`)
- **Method `__call__(self, request)` (`profit/middleware.py:9-16`):**
  - **What it does:** Checks `request.path_info.lower()`. If it ends with `.html` or `.htm`, skips WhiteNoise (`return self.get_response(request)`) so Django URL routing and RBAC (`profit/views.py`) handle it. Otherwise delegates to `WhiteNoiseMiddleware.__call__` to serve static files (CSS, JS, images, manifest). If the path is `"/sw.js"`, forces `Cache-Control: no-cache, must-revalidate` so browsers always check for service-worker updates.
  - **Inputs:** `request` (`HttpRequest`).
  - **Outputs:** `HttpResponse`.
  - **Side effects:** Sets `Cache-Control` header on `/sw.js`.

---

### `profit/urls.py`
- **Purpose:** Root URL router mapping incoming paths to views and sub-app URL modules.
- **Depends on:** `profit/views.py`, `api/urls.py`, `apps/accounts/urls.py`, `apps/membership/urls.py`, `apps/finance/urls.py`.
- **Routes (`profit/urls.py:8-27`):**
  - `""` → `views.home` (`name="home"`)
  - `"admin/"` → Django admin
  - `"api/"` → `include("api.urls")`
  - `"accounts/"` → `include("apps.accounts.urls")`
  - `"membership/"` → `include("apps.membership.urls")`
  - `"finance/"` → `include("apps.finance.urls")`
  - `"dashboard"` & `"dashboard/"` → `views.dashboard` (`name="dashboard"`)
  - `"<slug:group>/<slug:page>.html"` → `views.web_page_group_html`
  - `"<slug:page>.html"` → `views.web_page_html`
  - `"<slug:group>/<slug:page>"` → `views.web_page_group`
  - `"<slug:page>"` → `views.web_page`
  - Custom handlers: `handler404 = "profit.views.error_404"`, `handler403 = "profit.views.error_403"`.

---

### `profit/views.py`
- **Purpose:** Serves the public landing page, enforces server-side RBAC for every static `web/` HTML page (both extensionless and `.html`), dispatches `/dashboard` by user role, and renders branded 403/404 pages.
- **Depends on:** `apps.accounts.google_auth.ensure_google_user_columns`, `apps.membership.models.MemberProfile`, `apps.membership.services` (`member_access` and status messages), `templates/errors/portal_error.html`.
- **Used by:** `profit/urls.py`, `apps/accounts/views.py` / `api/auth.py` (via `resolve_post_login_redirect`).
- **Constants (`profit/views.py:24-46`):**
  - `PORTAL_LOGIN_URL = "/login"`
  - `PUBLIC_PAGES = {"welcome", "login", "join", "forgot", "faq", "terms", "privacy"}`
  - `INDEXABLE_PAGES = {"join", "faq", "terms", "privacy"}`
  - `LEGACY_HOME_ROLE = {"index": "OWNER", "cashier": "CASHIER", "member-home": "MEMBER", "trainer-portal": "TRAINER"}`
  - `OWNER_ONLY_PAGES = {"reports", "trainers", "cashiers", "announcements"}`
  - `STAFF_SHARED_PAGES = {"payments", "members", "attendance", "settings", "notifications"}`
  - `MEMBER_ONLY_PAGES = frozenset()`
  - `TRAINER_PAGES = {"members", "attendance", "schedule", "announcements", "notifications", "profile", "settings"}`
  - `ONBOARDING_ROLES = {"CASHIER", "TRAINER", "MEMBER"}`

#### Functions in `profit/views.py`
1. `_serve_web_page(relative, *, indexable=False)` (`profit/views.py:49-60`):
   - Reads `web/<relative>.html` from disk and returns an `HttpResponse` (`text/html; charset=utf-8`), raising `Http404` if missing. Sets `X-Robots-Tag: noindex, nofollow` unless `indexable=True`.
2. `_portal_not_found_forbidden(request, message=None, heading="Page not found", eyebrow="ProFit · Page not found")` (`profit/views.py:66-77`):
   - Renders `templates/errors/portal_error.html` with HTTP 403 without revealing restricted URLs.
3. `error_404(request, exception=None)` (`profit/views.py:80-91`):
   - Global 404 handler rendering `templates/errors/portal_error.html` with HTTP 404.
4. `error_403(request, exception=None)` (`profit/views.py:94-96`):
   - Global 403 handler delegating to `_portal_not_found_forbidden`.
5. `_role_of(user)` (`profit/views.py:99-100`) & `_is_active_user(user)` (`profit/views.py:103-104`):
   - Pure helpers returning uppercase `user.role` and checking `is_authenticated and is_active`.
6. `resolve_post_login_redirect(user, raw_next)` (`profit/views.py:107-163`):
   - Validates and normalizes a `?next=` redirect URL after login. Maps legacy home paths (`/index`, `/cashier`, `/member-home`, `/trainer/index`, `/trainer-portal`) to `/dashboard` (preserving query/fragment) if allowed for the user's role, or falls back to `/dashboard`. Checks `PUBLIC_PAGES`, `OWNER_ONLY_PAGES`, `STAFF_SHARED_PAGES`, `MEMBER_ONLY_PAGES`, `profile`, `onboarding`, `/trainer/*`, `/finance/*`, `/membership/*`, `/accounts/*` against the user's role.
   - **Called from:** `api/auth.py` and `apps/accounts/views.py` after login/OTP/Google auth.
7. `dashboard(request)` (`profit/views.py:166-187`):
   - Requires authentication (redirects to `/login?next=/dashboard`), calls `ensure_google_user_columns()`, verifies `is_active`, and serves `index.html` (OWNER), `cashier.html` (CASHIER), `trainer/index.html` (TRAINER), or `member-home.html` (MEMBER), or 403 otherwise.
8. `web_page(request, page)` (`profit/views.py:190-274`):
   - Handles `/<page>`:
     - `/welcome` → 301 redirect to `/`; `/member-portal` → redirect to `/join`.
     - `/login` → redirects to `/dashboard` if already logged in and not gated by `requires_first_login_gate`; otherwise serves `login.html`.
     - Other `PUBLIC_PAGES` → served directly (with `indexable` flag).
     - Protected pages: verifies file exists and page slug is in known sets; redirects anonymous users to `/login?next=...`; checks `is_active`.
     - Legacy home slugs (`index`, `cashier`, `member-home`, `trainer-portal`): checks role match, then redirects to `/dashboard` (403 on mismatch).
     - `MEMBER` role: allows `profile`, `onboarding`, and `claim` (note: `web/claim.html` was deleted, so `/claim` hits 404 at line 210); otherwise calls `member_access(profile)` and returns branded 403 with `TRIAL_ENDED_MESSAGE`, `NO_MEMBERSHIP_MESSAGE`, or `TRIAL_PROFILE_ONLY_MESSAGE`.
     - `onboarding` slug: redirects `OWNER` to `/dashboard`; allows `ONBOARDING_ROLES`.
     - `OWNER_ONLY_PAGES`: requires `OWNER`.
     - `STAFF_SHARED_PAGES` and `profile`: requires `OWNER` or `CASHIER`.
9. `web_page_group(request, group, page)` (`profit/views.py:277-290`):
   - Handles `/<group>/<page>`. Only allows `group == "trainer"` and `page in TRAINER_PAGES` or `"index"`. Requires active `TRAINER` user; redirects `/trainer/index` to `/dashboard`.
10. `web_page_html(request, page)` (`profit/views.py:293-302`) & `web_page_group_html(request, group, page)` (`profit/views.py:305-310`):
    - Delegates to `web_page` / `web_page_group`; if status is 200, redirects to the clean extensionless URL (otherwise returns the redirect/403/404 response).
11. `home(request)` (`profit/views.py:313-318`):
    - Public landing page at `/`. Serves `web/welcome.html` directly with no auth and no DB queries, falling back to `templates/home.html`.

---

### `profit/tests/`
- `test_clean_urls.py`: Verifies `/`, extensionless public URLs, anonymous redirect to `/login?next=`, 404s, no `.html` links inside `web/*.html`, and URL reverse names.
- `test_installable.py`: Verifies `/manifest.webmanifest` content type and JSON contract, PNG icon dimensions/8-bit RGB without alpha, install meta tags across `templates/base.html` and all `web/**/*.html`, UTF-8 mojibake absence, install card presence on 3 pages, `install-help.js` constraints, and `/sw.js` + `api.js` + `site-footer.js` + `auth.js` offline-read & logout-wipe behavior.
- `test_member_home_ui.py`: Checks `web/member-home.html` summary fields omit `Start Date` / `Duration` / `Remaining coverage` and keep `Expiration Date` / `Remaining Days` / `Status & Payment`.
- `test_mobile_css.py`: Checks `web/mobile.css` syntax/rules, `/mobile.css` HTTP 200, and that every `web/**/*.html` and `templates/base.html` loads `/mobile.css` last in `<head>`.
- `test_portal_rbac.py`: Comprehensive matrix testing anonymous blocking, public pages, `/dashboard` dispatch for all 4 roles, cross-role isolation (403), inactive user blocking, and branded 404.
- `test_seo.py`: Checks `robots.txt`, `sitemap.xml`, `/welcome` 301 redirect, `X-Robots-Tag: noindex, nofollow` on private pages, JSON-LD / SEO text in `welcome.html` and `faq.html`, and `alt` text on images. (**Note:** `test_seo.py:74` asserts `"+639122617663"`, which may now conflict with the updated phone number `0906 053 6064` noted in `PROJECT-LOG.md`.)
- `test_static_build.py`: Unit tests `app_css_built_check` outside `collectstatic`, missing `app.css`, empty `app.css`, and valid `app.css`.
