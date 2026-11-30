# Progress record

Running notes for roadmap steps: what the repo looked like before the change, what was changed, what was checked, and what is still open. `ROADMAP.md` is the checklist; this file is the evidence.

## 2026-11-16 — Phase 4.5: Installable Web App

### Baseline (before any change)

Checked by reading the repo, then confirmed with `python manage.py collectstatic` output.

- A static manifest existed at `web/manifest.webmanifest` with icons in `web/icons/` (`icon-192.png`, `icon-512.png`, `icon-512-maskable.png`) — real PNGs, 24-bit RGB, correct sizes, but no `id`, relative URLs, and background `#0b1220`.
- A service worker existed: `web/sw.js` (offline app shell cache) registered by `web/pwa.js` from the staff pages. The step forbids both.
- `theme-color` existed on 14 pages with four different values that are not portal colours: `#0d9488`, `#0b0b0d`, `#07080c`, `#0A0E17`.
- 14 of 28 pages had no manifest link at all: `login`, `join`, `forgot`, `welcome`, `member-portal`, `trainer-portal` and all eight `trainer/*` pages.
- No `apple-touch-icon`.
- Portal colours are in `web/styles.css:17` (light `--bg:#f0f2f5`) and `:56` (dark `--bg:#18191a`); the accent is gold `#e8b93a`. The staff pages' own dark chrome uses `#0a0e17` (`#0A0E17`, 11 uses across the portal CSS), which is what the manifest and the icons use. The dark theme is chosen by the user and stored in `localStorage`, not taken from the operating system - hence **one** theme colour, not two.
- Two surfaces: `templates/base.html` (a real shared `{% block %}` head) and the static pages in `web/`, which are standalone files with no shared partial. Both had to carry the tags.
- Static files: WhiteNoise with `CompressedManifestStaticFilesStorage` (`staticfiles/` + `web/` via `WHITENOISE_ROOT`). Hashed names mean icon URLs must be built with `static()`.
- No middleware forces login on every URL, and nothing adds `Cache-Control: no-store`, so nothing had to be excluded for the manifest.
- No page is open to every role: `web/settings.html` and `web/profile.html` are staff-only, members only get `member-home.html`, trainers use `web/trainer/`. The card therefore went on three pages instead of one.

### What was changed

- `web/manifest.webmanifest`: a static file with the contract values (`id`/`start_url`/`scope` = `/`, name/short_name `ProFit`, `standalone`, `#0a0e17` theme and background, no orientation lock) and icons at `/static/icons/...`. No Django view needed: `WHITENOISE_ROOT = web` already serves `web/` at the site root.
- `profit/settings.py`: `.webmanifest` added to `WHITENOISE_MIMETYPES` as `application/manifest+json` (Python's mimetypes does not know the extension, so it would otherwise be served as octet-stream and ignored); `static/icons` and `static/js` added to `STATICFILES_DIRS` as prefixed entries, so the URLs are `/static/icons/...` and `/static/js/...`. Verified by a real `collectstatic`: the files land in `staticfiles/icons/` and `staticfiles/js/` with hashed names (the un-hashed names stay served too, which is what the static manifest points at).
- `static/icons/`: `icon-192.png`, `icon-512.png`, `maskable-icon-512.png`, `apple-touch-icon.png`, all exported from the approved `web/logo.jpg` (centre crop on the dark portal background `#0a0e17`; maskable art kept inside the middle 80%). 8-bit, colour type 2 (RGB), no alpha. No image library was added.
- `templates/base.html` and all 27 `web/**/*.html` pages: one canonical block of manifest link, one `theme-color` (`#0a0e17`), the Apple touch icon and the three Apple web-app meta tags. Old `theme-color` tags and `pwa.js` tags were removed.
- `static/js/install-help.js`: changes the card text from "Checking..." to either "You're using the installed app." or the steps, using `(display-mode: standalone)`, `navigator.standalone` and a display-mode change listener. No `serviceWorker`, no `beforeinstallprompt`, no install button.
- Install card added to `web/settings.html`, `web/trainer/settings.html`, `web/member-home.html`.
- Deleted `web/sw.js` and `web/pwa.js`.
- Tests: `profit/tests/test_installable.py` (9 tests).

### Checks run

- `python manage.py test` → 205 tests, OK (8 of them new).
- `python manage.py check` → 1 pre-existing warning: `static/dist` does not exist locally because `app.css` is only built by the Vercel build. Not caused by this step.
- `ruff check profit/views.py profit/urls.py profit/tests/` → clean. `ruff check .` on the whole repo → 185 errors **before and after** this step; the repo has no ruff configuration file, so the default rule set flags long-standing code (`profit/settings.py` alone has `import sys` above the docstring and an unused `noqa`). No new errors were introduced; a repo-wide lint pass is a separate decision.
- Not run: the real-phone gate. Install only works on the deployed HTTPS site, so it is the owner's manual check.

### Deviations and notes

- Install card on three pages, not one shared partial: the portal has no single page every role can open.
- One `theme-color` (`#0a0e17`, the dark portal chrome) because the theme is a user setting, not an OS setting. A user on the light theme may briefly see a dark launch splash - accepted.
- `web/` pages hard-code `/static/icons/apple-touch-icon.png` and `/static/js/install-help.js` because they are plain HTML with no template tags. Only the Django pages and the manifest use `static()` / `{% static %}`.

### Still open

- Owner phone checklist in `ROADMAP.md` Phase 4.5 (iPhone Safari and Android Chrome, roles, sign-out, deactivated account, installed-card text).


## 2026-11-27 06:38 — Owner real-phone PWA checklist (not yet run)
The app-shell service worker and standalone hint are implemented, but the real-phone gate still needs the owner to verify:

1. Android Chrome: open the live HTTPS site, use the browser menu, choose **Install app / Add to Home screen**, then launch from the home-screen icon.
2. Confirm the green browser bar is gone and the app opens full screen.
3. Sign in as Owner, Cashier, Trainer and Member; confirm each role reaches its correct home.
4. Sign out and back in; confirm the 3-day session still works.
5. iOS Safari: use **Share → Add to Home Screen**, launch from the icon, and confirm only the normal status bar remains.
6. Open a link from email or social app; confirm the hint asks to add to home screen and is dismissible.

Do not mark Phase 4.5 complete until these checks are recorded here.

## 2026-11-30 20:55 — Mobile Responsiveness Audit & Unified `web/mobile.css`

### Baseline audit (headless Edge emulation at 360, 390, 768, 1024px)
- **Overflowing / unstacked tables (< 640px):** `member-home.html` (Membership `742px`, Attendance `640px`), `trainer/index.html` (`500px`), `trainer/members.html` (`681px`), `trainer/attendance.html` (`500px`), plus `.fn-table-scroll` tables on `payments.html` / `reports.html` and `.csh-table` on `cashiers.html`.
- **Inputs under 16px (iOS Safari zoom):** `member-home.html` (Profile, Schedule, Diary, Health inputs `13.8–15px`), `payments.html` (`#subSearch`, `#histSearch` `13px`, `#rejectPaymentReason` `14px`), `reports.html` (`#txSearch` `13px`), `trainer/*` (`13–13.5px` across search, date, profile, and session modal inputs), `cashiers.html` & `trainers.html` modals (`13–13.5px`), `faq.html` (`15px`).
- **Tap targets under 44px (<= 768px):** Topbar theme/bell/avatar icons (`30–38px`), sidebar nav links (`42px`), chart period chips & steppers (`28–34px`), modal close & action buttons (`34–42px`), `cashier.html` `Today`/`Recent` buttons (`30px`), `members.html` view toggles (`32px`), `settings.html` font buttons (`38px`) & sidenav links (`42px`), `join.html` password eye buttons (`40px`), `welcome.html` nav button & carousel controls (`28–36px`), `.pf-pwa-hint` "Got it" button (`32px`).
- **Clipped modals & fixed-bar overlaps:** `cashiers.html` and `trainers.html` modals exceeded `90dvh` (`812px` on `844px` viewport); `#proofPreviewModal` had inline `max-width: 900px`; `trainer/*` pages rendered `.bottom-nav` at `768px` with `0px` body bottom padding (`24px` main padding), covering bottom content.

### What was changed
- Created `web/mobile.css` and loaded `<link rel="stylesheet" href="/mobile.css?v=1">` last in `<head>` across all 30 `web/**/*.html` pages and `templates/base.html`.
- Added regression checks in `profit/tests/test_mobile_css.py`.

### Emulator verification (post-fix)
- Re-audited all 29 active pages at 360, 390, 768, and 1024px plus hidden tabs and opened modals in headless Edge:
  - Overflowing/unstacked tables under 640px: **0**
  - Mobile inputs under 16px: **0**
  - Clipped modals on phones: **0**
  - Non-calendar interactive tap targets under 44px (<= 768px): **0** (7-column `.pp-cal-day` month cells stay `38×44px` at 360px by grid math)
  - Fixed bottom bars (`#pfMobTabs`, `#memberMobTabs`, `#bottomNav`) have `env(safe-area-inset-bottom)` padding and full content clearance up to `980px`.

### Owner real-phone checklist (not yet run)
Test on a real **Android (Chrome)** and **iPhone (Safari)** before signing off:
1. Open `member-home`, `payments`, `cashier`, `members`, `settings`, `trainer/*`, `login`, and `join` in portrait and rotate once to landscape; confirm zero unwanted sideways page drag.
2. Scroll to the very bottom of a staff page, member page, and trainer page on iPhone (with home indicator) and confirm the bottom tab bar has safe-area spacing and does not cover the last button or card.
3. Under 640px width, open Member History/Payments, Payments (Subscription/History/Review), Reports, and Trainer Roster/Attendance; confirm every table row displays as a readable labeled card.
4. Open modals (`Edit payment`, `Proof preview`, `Reject payment`, `GCash QR`, `Member QR`, `Settings drawers`, `Add Trainer/Cashier`, `Terms/Privacy` on Join); confirm each fits the phone width and scrolls inside cleanly without clipping buttons.
5. Tap search bars and form fields on iPhone Safari (Profile, Diary, Payments, Trainer Profile, Login/Join); confirm Safari does **not** zoom the page in on focus.
6. Confirm topbar buttons (theme, bell, avatar), filter chips, and primary CTAs tap comfortably with a thumb.
