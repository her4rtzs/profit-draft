# `templates/`, `components/`, and `static/` — Django-Templated Surface & Build Assets

This note covers the server-rendered Django template surface (`templates/`), reusable `django-components` (`components/`), Tailwind/daisyUI build configuration (`static/src/`), and install-card client helper (`static/js/install-help.js`).

---

## `components/` (`django-components`)

Registered explicitly in `profit/settings.py:318-321` (`autodiscover: False`).

### `components/button/` (`button.py`, `button.html`)
- **Purpose:** Renders a daisyUI `<button>` element.
- **Class `Button(Component)` (`components/button/button.py:10-20`):**
  - `get_context_data(self, label="", variant="primary", type="button", extra_classes="")`: Passes those 4 props to `button.html`.
- **Template (`components/button/button.html:1`):** `<button type="{{ type }}" class="btn btn-{{ variant }} {{ extra_classes }}">{{ label }}</button>`.
- **Used by:** `apps/membership/checks.py` (system check `membership.E001`) and `templates/membership/member_detail.html:38` (note: in `member_detail.html` it renders a button with no link/click handler).

### `components/icon/` (`icon.py`, `icon.html`)
- **Purpose:** Inlines vendored Lucide SVG icons from `static/vendor/lucide/<name>.svg` at render time (no CDN, no runtime JS).
- **Class `Icon(Component)` (`components/icon/icon.py:21-26`):**
  - `get_context_data(self, name="", css_class="")`: Calls `_load_svg(name)` and passes `svg` + `css_class` to `icon.html`.
- **Helper `_load_svg(name)` (`components/icon/icon.py:29-36`):** Validates `name` against `[a-z0-9-]` (preventing path traversal), reads `static/vendor/lucide/<name>.svg` if present, returns `mark_safe(svg)` or empty string if missing.
- **Template (`components/icon/icon.html:1`):** `<span class="inline-flex items-center {{ css_class }}" aria-hidden="true">{{ svg }}</span>`.
- **Used by:** `templates/base.html`, `templates/home.html`, `templates/membership/member_list.html`, `templates/membership/member_detail.html`.

---

## `static/src/` and `static/js/`

### `static/src/package.json` (`static/src/package.json:1-13`)
- **Purpose:** Defines npm `build` script (`tailwindcss -i ./input.css -o ../dist/app.css --minify`) with devDependencies `tailwindcss@3.4.10` and `daisyui@4.12.10`.
- **Used by:** `vercel.json` `buildCommand` (`npm --prefix static/src install && npm --prefix static/src run build`).

### `static/src/tailwind.config.js` (`static/src/tailwind.config.js:1-74`)
- **Purpose:** Configures Tailwind dark mode (`[data-theme="dark"]`), content scan paths (`../../templates/**/*.html`, `../../components/**/*.html`, `../../apps/**/templates/**/*.html`), custom `profit.*` navy/gold color palette, and two daisyUI themes (`profitLight` and `profitDark`).

### `static/src/input.css` (`static/src/input.css:1-27`)
- **Purpose:** Tailwind entry stylesheet (`@tailwind base/components/utilities`) plus `--pf-*` CSS custom properties for light and dark themes.

### `static/js/install-help.js` (`static/js/install-help.js:1-26`)
- **Purpose:** Client-side helper for the "Install the app" card on `web/settings.html`, `web/trainer/settings.html`, and `web/member-home.html`.
- **Behavior:** Uses `window.matchMedia("(display-mode: standalone)")` and `window.navigator.standalone === true` (`isInstalled()`, `render()`). When installed, updates `#installHelpStatus` to `"You're using the installed app."` and hides `[data-install-steps]`; otherwise displays `"You can add ProFit to your home screen:"` and reveals steps. Attaches a `change` listener (or legacy `addListener`) on the media query. Contains no `serviceWorker` or `beforeinstallprompt` logic.

---

## `templates/` (Django-Rendered Pages)

### Base & Error Templates
- `templates/base.html` (`1-38`): Base HTML5 shell with `data-theme="profitDark"`, PWA manifest/Apple meta tags, compiled `{% static 'app.css' %}`, `/mobile.css?v=4`, vendored `htmx.min.js` & `alpine.min.js`, top navbar with Alpine menu toggle (`Members`), and `{% block content %}`.
- `templates/home.html` (`1-83`): Fallback Django landing page rendered by `profit.views.home` only if `web/welcome.html` does not exist. Links to `membership:member_list`, `accounts:login`, `accounts:signup`.
- `templates/403.html` (`1`) & `templates/404.html` (`1`): Both simply include `templates/errors/portal_error.html`.
- `templates/errors/portal_error.html` (`1-191`): Standalone branded error card (dark/light theme read from `localStorage.theme` + `pf-staff-explicit-light` before paint; Google Fonts CDN; inline CSS). Shows `eyebrow`, `heading`, `message`, and either `Back to Dashboard` (`/dashboard` if authenticated) or `Sign in` (`/login`) + `Back to Home` (`/`).

### Finance & Membership Templates
- `templates/finance/dashboard.html` (`1-11`): Owner-only placeholder shell rendered by `apps.finance.views.financial_dashboard` (`/finance/`), noting reporting is deferred on this Django-template surface (real reports live in `web/reports.html`).
- `templates/membership/member_list.html` (`1-41`): Staff member table rendered by `apps.membership.views.member_list` (`/membership/`). Includes an HTMX live search input (`hx-get="{% url 'membership:member_search' %}"`, 300ms debounce) targeting `#member-rows`.
- `templates/membership/_member_rows.html` (`1-14`): HTMX partial rendering `<tr>` rows (`username`, status badge, `expiry_date`, link to `membership:member_detail`).
- `templates/membership/member_detail.html` (`1-40`): Renders member summary card and attendance history table. Line 38 renders a `button` component (`"Back to members"`) without an `<a>` link or click handler.

### Account Templates (`templates/accounts/`)
- `templates/accounts/login.html` (`1-105`): Django template login page (`/accounts/login/`) extending `base.html`, posting `email`, `password`, and `{% csrf_token %}` to `accounts:login`. (Line 102 still displays outdated note `"Staff and owners sign in via the admin site."`)
- `templates/accounts/signup.html` (`1-95`): Django template email+password signup page (`/accounts/signup/`) posting to `accounts:signup`.
- `templates/accounts/verify.html` (`1-185`): 6-digit signup OTP entry (`/accounts/verify/`). Includes inline JS for numeric input sanitization, 60-second resend countdown (`data-cooldown`), and `fetch` POST to `accounts:resend_otp` with `X-CSRFToken` (plus HTMX fallback attributes on `#resendForm`).
- `templates/accounts/_resend_status.html` (`1-14`): HTMX partial rendering resend outcome alerts (`sent`, `cooldown`, `rate_limited`, `send_failed`, `expired`).
- `templates/accounts/accept_invite.html` (`1-276`): Standalone dark-themed page (`/accounts/invite/accept/<id>/<token>/`) for Cashier/Trainer invite acceptance. Shows invited email & role, password/confirm form (with inline `Show`/`Hide` toggles), and Google OAuth button (`#inviteGoogleBtn`) that loads Google GSI `initTokenClient` (or falls back to `accept_invite_google_start` redirect) and POSTs `access_token` to `accept_invite_google`.
- `templates/accounts/onboarding_otp.html` (`1-167`): Standalone dark-themed Step 1 first-login verification page (`/accounts/onboarding/otp/`). Enforces 6-digit code submission, resend countdown + JSON `fetch` resend (`accounts:onboarding_otp_resend`), and a Cancel button that POSTs to `accounts:logout`.
- `templates/accounts/onboarding_consent.html` (`1-247`): Standalone dark-themed Step 2 legal consent page (`/accounts/onboarding/consent/`). Fetches `/terms` and `/privacy` in-browser, extracts `.legal-card` HTML, requires scrolling to the bottom of **both** documents (`scrollTop + clientHeight >= scrollHeight - 18`) before unlocking `#id_accept_terms` and `#id_accept_privacy` checkboxes and enabling `#legalAgreeBtn`, and POSTs consent to `accounts:onboarding_consent`.
