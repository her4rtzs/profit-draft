# Decision Log

One note per decision, oldest first; entries with an `Unknown` date are listed last. Each note holds the full decision, reason, trade-offs and evidence.

- [[2026-10-07 Django scaffold and fail-fast settings]]: Turn off `django-components` autodiscovery, declare the `TEMPLATES` loader chain explicitly, keep...
- [[2026-10-07 Membership API isolates each member]]: Keep `CanViewAttendance` as an object-level permission only
- [[2026-10-07 Webhook follows binding spec, single writer]]: Hash the byte-exact message `t.encode() + b"." + raw_body` as the binding spec requires (overriding `design.md`)...
- [[2026-10-07 Session and CSRF login as plain views]]: Implement login/CSRF as plain Django views, not DRF APIViews
- [[2026-10-10 Public landing page reads no data]]: Require the owner to authenticate the `gh` CLI before pushing
- [[2026-10-10 Custom email-OTP auth, no third-party package]]: Build member login/signup/verify as plain Django views
- [[2026-10-10 Custom auth keeps privileged roles out]]: Approve the design: public self-signup can create only Members
- [[2026-10-10 Hold the commit until the build is verified]]: Keep all member-auth changes in the working tree until explicitly told to commit
- [[2026-10-12 Commit member-auth files only]]: Stage by explicit path
- [[2026-10-18 Landing page rebuilt then reverted]]: Rebuild `welcome.html` as one document with one token set instead of patching, remove the intro overlay, blurred...
- [[2026-10-18 ROADMAP.md added, AGENTS.md source of truth]]: Put `ROADMAP.md` at the repo root, declare `AGENTS.md` authoritative, align names to the code...
- [[2026-10-18 Merge duplicate tree, root wins]]: Back up the two append-only files before pulling, fast-forward `8087505` → `0953a92`, choose the root tree as...
- [[2026-10-18 AGENTS.md describes both portal surfaces]]: Split the old single "Web (staff portal)" stack line into one line for static `web/` and one for Django...
- [[2026-10-18 Architecture.md rewritten to match code]]: Check every claim against the code, rewrite the payment section to PayMongo test mode with methods from...
- [[2026-10-18 File organisation removes duplicate tree]]: Delete `ProFit-combined/` (278 files), `web/member-dashboard.js`, `web/member-portal.js`, clean conflict markers...
- [[2026-10-18 Fetch, rebase, preserve both log entries]]: Fetch before pushing, rebase onto teammate commit `4e1812c` instead of merging, and resolve the `PROJECT-LOG.md`...
- [[2026-10-29 Skeleton loaders in real HTML containers]]: Put skeletons in the actual list containers rather than injecting them from script
- [[2026-10-29 Weekly goal and streaks made Manila-local]]: Remove hardcoded demo check-ins, count the current Monday–Sunday ISO week instead of a rolling 7-day window, use...
- [[2026-10-30 Every staff list row becomes a card]]: Every staff list row becomes a card under 768 px instead of a scrolling table
- [[2026-10-30 members.html reuses its Cards view]]: `members.html` reuses its existing Cards view on phones instead of restyling its table twice
- [[2026-11-08 Daily plan added at PHP 80]]: Add a `daily` plan at ₱80 (8,000 centavos, 1 day) in the two backend constants, the two frontend plan lists and...
- [[2026-11-08 Member check-in through shared service]]: Add `POST /api/member/check-in/` in `api/member.py`, call `check_in_member(profile, recorded_by=request.user)`...
- [[2026-11-08 Demo check-in state scoped per member]]: For an authenticated member derive "checked in today" only from the server-provided attendance list
- [[2026-11-12 Workspace source restored to 1090e89]]: Check out all 32 codebase files from commit `1090e89` while keeping `PROJECT-LOG.md` append-only.
- [[2026-11-13 Diverged master branches merged, logs kept]]: Merge local `master` (revenue chart year selector) with `origin/master` (`5a73caa`, sidebar z-index), keep both...
- [[2026-11-13 Validation and security docs from code]]: Write the data-validation and security/privacy sections from the implemented ORM constraints, DRF serializers...
- [[2026-11-14 Serverless deploy keeps migrations out]]: Revert `vercel.json`'s `buildCommand` to npm build + `collectstatic` (no `manage.py migrate`) and handle a missing...
- [[2026-11-14 Root URL and head guard stop dashboard flash]]: Set `WHITENOISE_INDEX_FILE = False` so `/` reaches `views.home` → `web/welcome.html`
- [[2026-11-14 Debug screenshots and prototypes removed]]: Delete 15 root debug/screenshot files, the empty `scratch/` directory, `web/sidebar-fx.css`...
- [[2026-11-15 Trainer subpages get shared design]]: Add the shared `.tw-*` component set in `web/trainer/trainer.css` to all seven trainer subpages and extend...
- [[2026-11-15 Notifications server-synced, not seeded]]: Remove the six hardcoded staff and three trainer placeholder notifications
- [[2026-11-16 Member endpoint requires auth, real records]]: Enrich `GET /api/member/me/` with `IsAuthenticated` and real `Subscription`, `Enrollment` and `Payment` data...
- [[2026-11-16 Installable web app, no service worker]]: Make the portal installable with a public manifest, four icons exported from the approved logo, head tags on every...
- [[2026-11-16 Manifest static file, dark chrome colour]]: Serve `web/manifest.webmanifest` as a static file instead of a Django view, register `.webmanifest` as...
- [[2026-11-16 Home hero says QR Ph only]]: Change the home hero lead and its "Pay online" chip to QR Ph and leave every other public GCash/Maya/card mention...
- [[2026-11-19 Decorative CSS layer removed]]: Remove the repeated edge stripes, radial halos, sparkline/watermark SVGs, icon glows, chart swoosh and duplicate...
- [[Unknown PayMongo Checkout Sessions]]: PayMongo **Checkout Sessions** are used rather than payment intents
- [[Unknown Pay-first join has no account until paid]]: Pay-first join: a person paying to join has **no account** until the webhook confirms
- [[Unknown Desk payments live in ManualPayment]]: Desk payments live in `finance.ManualPayment`, separate from `billing.Payment`
- [[Unknown Member photo is a base64 data URL]]: Member photo is a base64 data URL in `MemberProfile.photo_data`, not Supabase Storage
- [[Unknown PayMongo test mode and payment methods]]: PayMongo runs in **test mode only**; methods come from `PAYMONGO_PAYMENT_METHODS`
- [[Unknown Local development falls back to SQLite]]: Local development falls back to SQLite when `DATABASE_URL` is unset
- [[Unknown web served at root by WhiteNoise]]: `web/` is served at the site root by WhiteNoise, same origin as `/api`
- [[Unknown Session and CSRF auth only]]: Mobile and web clients use Django **session + CSRF** auth only; no token endpoint and no CSRF-exempt login
- [[Unknown DEBUG defaults to off]]: `DEBUG` defaults to **off**
- [[Unknown ALLOWED_HOSTS fails fast]]: `ALLOWED_HOSTS` fails fast when `DEBUG=False` and the value is unset
- [[Unknown Pay-first join]]: Adopt a pay-first join flow: a joining member pays before an account is created.
- [[Unknown Theme and layout state before first paint]]: Put theme and layout state on the `<html>` element in a script at the top of the head, before first paint, and...
- [[2026-11-19 Fix cream-theme muted text contrast]]: Cream `--muted` goes to `#5c5f6b`; two hardcoded copies use the token.
- [[2026-11-19 member-shell owns the hero actions]]: One owner for `.member-hero-actions`; stack the hero buttons below 400 px.
- [[2026-11-19 One shared heading and skip-link shell]]: Skip link and h1 fallback via site-footer.js; nine staff pages get a static h1.
- [[2026-11-19 Polish chart labels and accessible names]]: Chart labels use `--muted`, donut legends become buttons, bell labels stop contradicting the badge.
- [[2026-11-19 Dashboard CSS loads as one generated bundle]]: One bundle replaces 12 render-blocking dashboard stylesheets plus the inline effect block, in the original cascade order.
- [[2026-11-19 One Google Fonts request for the dashboard]]: Caveat, Figtree, Inter and Plus Jakarta Sans move into one font request; the duplicate Plus Jakarta Sans request is gone.
- [[2026-11-19 Give small labels a 12px floor]]: 27 small labels move from 10.5px to 12px; only decorative kickers stay at 11px.
- [[2026-11-19 Remove dead ui-final.css and ui-fixes.js]]: Delete two no-op files and their page tags; no live references remain.
- [[2026-11-19 Distill to one gold palette]]: One Gold accent and one token source (spotify.css); strip leftover decoration and regenerate the dashboard bundle.
- [[2026-11-19 Remove the mobile Expo skeleton]]: Delete the dead Expo skeleton and update config/docs to one installable web portal.
- [[2026-11-19 Member-only Google Sign-In with verified linking]]: Member-only Google Sign-In with pure-stdlib RS256 verification and password-verified account linking.
- [[2026-11-19 Darken trainer light-mode foregrounds]]: Dark ink for trainer amber/green/blue/red on cream; 16 real low-contrast sites cleared, soft tints kept pale.
- [[2026-11-19 Staff pages load the single dashboard bundle]]: Six staff pages drop from 15 stylesheets to one shared bundle plus their page-specific CSS; below-fold images go lazy.
- [[2026-11-19 Fail the deploy when Tailwind CSS is missing]]: collectstatic errors (profit.E001) when the compiled app.css is absent, so a broken Tailwind build fails the deploy instead of 500ing at request time.
- [[2026-11-19 One token root in spotify.css]]: 14 shadowed :root blocks folded into one canonical block in spotify.css; all 138 token values preserved and dashboard.css regenerated, !important rules kept as load-bearing.
- [[2026-11-19 Roll back undelivered OTPs and support SMTP]]: Roll back undelivered OTPs on failure, add Resend User-Agent + SMTP fallback, and surface delivery errors.
- [[2026-11-20 Clean extensionless URLs for web pages]]: Serve web/ pages at extensionless URLs and drop .html from every internal link; the landing page loads at the bare domain.
- [[2026-11-20 Email notifications and custom domain sender]]: Send email notifications via custom domain `noreply@functionalfitnessgym.site`, add 403/422 Resend fallback, and align OAuth/CSRF hosts.
- [[2026-11-20 Profile settings and legal pages load one global CSS bundle]]: Five pages drop from 13-14 stylesheets and up to four font families to one generated bundle and two fonts.

- [[2026-11-20 Google popup flow and real Gmail validation]]: Use `same-origin-allow-popups` COOP + OAuth2 `initTokenClient` popup instead of `gsi/transform`, and enforce real Gmail/email validation.
- [[2026-11-20 Cashier portal reusing staff shell and RBAC]]: Map CASHIER to a distinct portal at /cashier reusing the Staff UI/UX shell, read-only overview endpoint, and server-side RBAC.
- [[2026-11-20 Three-step password reset and anti-spam OTP mail]]: Split forgot-password into Email -> Verify OTP -> Change Password, align SMTP fallback From headers, and send transactional HTML/headers to reduce spam.
- [[2026-11-21 Free sign-up with a seven-day trial]]: Free sign-up creates a Member in `trial` for 7 days with app access only, no gym membership and no attendance.
- [[2026-11-21 GCash claims reviewed by staff]]: GCash payments are claims with a reference and a Drive screenshot link, approved by Owner or Cashier; only approval enrolls, in one transaction.
- [[2026-11-21 Trial status with a server-set end date]]: Add a `TRIAL` member status and nullable `trial_ends_at`, set by one service to now + 7 days and judged by Asia/Manila local dates.
- [[2026-11-21 Sign-up creates a trial member without a checkout]]: Join sign-up creates a `trial` Member through one service, returns a login URL, and stops calling the PayMongo checkout.
- [[2026-11-21 Server-side trial and membership access]]: Trial members reach only their own profile; expired trials get a clear 403 and no member features, computed per request with no cron job.
- [[2026-11-21 Payment claims get their own model]]: GCash claims use a new `PaymentClaim` table with a conditional unique reference; old `Payment` history is untouched.
- [[2026-11-21 Member GCash claim submission]]: Members submit only a reference and a Drive link; the server sets member, amount, method and status, and the link is never fetched.
- [[2026-11-21 Staff review of GCash claims]]: Owner/Cashier approve or reject pending claims from the Payments page; approval enrolls once in one transaction.
- [[2026-11-21 Approval notifies the member]]: Approval creates one in-app notification and its email mirror with the plan and expiry only; mail failure cannot roll it back.
- [[2026-11-21 Cash and GCash only at the desk]]: Desk payments are cash or GCash only; GCash needs a unique normalised reference and dashboards count approved claims too.
- [[2026-11-21 Online gateway code removed]]: Webhook, checkout client, settings and tests deleted; payment history tables and columns kept and shown as paymongo in reports.

- [[2026-11-21 Staff cashiers full names and phone duplicate warning]]: Add Owner-only Cashiers page under Staff, enforce first+last names with "Name not set" fallback, and add normalized PH phone duplicate warnings.
- [[2026-11-21 Persistent avatars cartoon defaults and sidebar logout]]: Store user avatars in DB, scope profile cache per user, add flat human cartoon default avatars across portals, fix sidebar logout, add Cashiers dropdown actions, and improve invite email deliverability.
- [[2026-11-21 Uniform faceless avatars and member onboarding wizard]]: Standardize six flat faceless human avatars with zero glow across all portals and add 8-step `/onboarding` wizard persisted in `MemberProfile.onboarding_data`.

- [[2026-11-22 Warm light mode notification popover and mobile tabs]]: Apply warm cream/gold light mode, prototype notification popover, and role-aware mobile bottom tabs across staff pages while keeping original fonts, RBAC rules, and live data.

- [[2026-11-22 Warm light mode notification popover and mobile tabs]]: Apply warm cream/gold light mode, prototype notification popover, and role-aware mobile bottom tabs across staff pages while keeping original fonts, RBAC rules, and live data.

- [[2026-11-22 Owner-editable membership plan prices in Settings]]: Store live plan prices in `finance.PlanPrice` (integer centavos) with public `GET /api/plans/` and Owner-only `PATCH /api/staff/plans/`, and redesign Settings into clean grouped cards.
- [[2026-11-22 Member payment card replaces claim page]]: Member GCash payment moved into My Membership with a stored plan, 10-13 digit references, trial access, status history, and submit/reject emails.
- [[2026-11-22 Payments for review replaces GCash claims]]: Cashier review table renamed with a Plan column, Confirm/Reject actions and a safe proof link.
- [[2026-11-22 Remove claim wording from the portals]]: All visible claim wording replaced with payment wording and dead claim page/script deleted.
- [[2026-11-22 Only staff and admin enroll members]]: AGENTS.md now names cash desk recording and payment confirmation as the only enrollment paths.
- [[2026-11-22 Add QR check-in using CDN scanner and existing endpoint]]: Added Member Check-in QR pass and Staff camera QR scanner reusing `POST /api/staff/attendance/check-in/`.
- [[2026-11-26 Unified 5-state interaction system in pf-system.css]]: Standardized Hover, Active, Pressed, Focus, and Disabled states across all portals and standalone pages via `web/pf-system.css?v=2` and cleaned inline styles.
- [[2026-11-26 Light mode 60-30-10 surfaces and animated empty-state mascot]]: Standardized light-mode 60/30/10 container/form surfaces in `web/pf-system.css?v=3` and `web/claim.html`, and added animated `web/img/empty-mascot.svg` across empty states.

- [[2026-11-26 Linked Google login and first-login gate]]: Allow linked Google login for all roles, enforce first-login OTP then ToS/Privacy consent gate, redesign invite accept with Google email-match & revocation, and add Settings Google connect/disconnect.

- [[2026-11-26 Allow new Google members on login via OTP gate]]: Route `/login` Google Sign-In through `authenticate_google_member` so brand-new Google users connect & enter `OTP -> Terms & Privacy` while unlinked Staff/Owner emails still redirect to `/login?error=not-linked`.

- [[2026-11-26 Enforce strict portal RBAC and unified dashboard URL]]: Block unauthenticated and cross-role access across all portals (including raw `.html` files via `ProtectedWhiteNoiseMiddleware`), redirect anonymous visitors to `/login`, and serve every role's workspace at `/dashboard`.
- [[2026-11-26 Database-backed trainer schedule and real API errors]]: Replaced hardcoded trainer timetable and silent `Trainer.demo` fallbacks with a DB-backed `TrainerSession` model/CRUD API, active-user RBAC checks, and real error/empty states across all 8 Trainer Portal pages.
- [[2026-11-27 Aggregate Activity Log from existing ORM tables]]: Build the per-user Settings Activity Log by querying existing ORM tables in `apps/accounts/activity.py` instead of adding a new ActivityLog table.
- [[Use noindex instead of robots.txt Disallow]]: Private pages are noindex by default while robots.txt stays permissive.
- [[Target local search terms with Google Business Profile plus on-page clarity]]: Local terms are targeted with GBP plus one clear keyword line, FAQ answers and HealthClub data.
- [[2026-11-27 Tinted Midnight Navy dark mode and soft warm-ivory light mode]]: Replace neutral grey/near-black dark mode with tinted Deep Midnight Navy (`#0D1526`/`#142038`/`#263B63`) + `#E8B93A` gold and soften Light Mode cards to `#FAF7F0` on `#EFE9DC`.
- [[2026-11-27 Pair Light Navy Blue with Dark Midnight Navy]]: Apply the owner's unified Navy + Yellow palette — Light (`#F7F8FC`/`#FFFFFF`/`#DDE3F0`/`#F5C518`/`#8A6A00`/`#0B1530`/`#4A5878`) and Dark (`#070B18`/`#0F1A33`/`#1F2F55`/`#F5C518`/`#F4F6FB`/`#9FB0D6`), plus Classic Navy Light sidebar (`#243866 -> #1F2F55`) and bumped cache-busters (`?v=39`/`?v=35`/`?v=37`).

- [[2026-11-27 Unify staff tablet navigation at 980px]]: Hide Owner/Cashier fixed sidebar and clear main-content left offset at `<= 980px` in `web/pf-system.css` so portrait tablets use the bottom tab bar cleanly without double navigation.
- [[2026-11-27 Safe offline read mode with auto-refresh and logout wipe]]: Added `web/sw.js` (Network-First HTML + static asset cache, never `/api/*`) and per-user offline `GET` caching in `web/api.js` with auto-refresh on reconnect, offline write blocking, and immediate cache wipe on logout or 401/403 (supersedes 2026-11-16 no-service-worker decision).

- [[2026-11-27 Align Trainer mobile UI and resolve cartoon avatars]]: Lock Trainer toggle switches at 46x26, align mobile 2-col hero buttons/2x2 filter grids/full-width search, center tablet/phone profile heroes at <=780px, and resolve Trainer/member avatars through ProFitAvatar.

- [[2026-11-27 Disable service worker on localhost HTTP]]: Keep Service Worker registration HTTPS-only, make web/sw.js bypass and self-unregister on local HTTP with an only-if-cached guard, and serve /sw.js with no-cache headers.

- [[2026-11-27 Circular logo crest and standalone auth UX]]: Put the gym logo inside the circular crest badge (removing text badges and duplicate square logo), fix clipped arches/collapsed phone pill/bleeding hero photo, add standalone Reset Password and smooth animations, and play the standalone splash once per launch.

- [[2026-11-30 Centralize mobile fixes in web mobile.css]]: Put all shared and per-page mobile/tablet responsive fixes in one final `web/mobile.css` loaded last on every `web/` page and `templates/base.html`.
- [[2026-12-01 Replace payment edit and delete with Owner void]]: Replaced Owner edit/delete of desk payments with non-destructive `voided` status, required reason, revenue exclusion, and GCash ref reuse.
- [[2026-12-01 Owner-editable GCash QR photo in DB]]: Added Owner-only GCash Payment QR upload/reset in Settings stored as a base64 data URL in `finance.GcashQrSetting` with `GET /api/gcash-qr/` portal sync.
- [[2026-12-01 Use overflow-x clip on html and body to preserve wheel scroll]]: Replaced `overflow-x: hidden` with `overflow-x: clip` on `html`/`body`/main containers so mouse-wheel scrolling works across all portals.
- [[2026-12-02 Member account deactivation request via Owner notification]]: Added Member Settings deactivation request modal and `POST /api/member/deactivation-request/` notifying active Owners without hard-deleting accounts.

- [[2026-12-03 Add archive and status filters across portals]]: Hide deactivated/voided/rejected records behind explicit status filters across Members, Cashiers, Payments, and Reports while keeping all rows intact and settled-only revenue totals.
- [[2026-12-03 Offline resume IndexedDB queue and drafts]]: Added per-user route resume, form draft persistence, /api/auth/refresh/ sliding check, and IndexedDB check-in/weight/activity write queue with Pending sync badges.
- [[2026-12-03 Web Push VAPID and PushSubscription model]]: Added pywebpush, notifications.PushSubscription, /api/push/* endpoints, Taglish/English VAPID alerts across 5 gym events, Settings toggles, and localhost push SW registration (supersedes 2026-11-27 Disable service worker on localhost HTTP).

- [[2026-12-04 Voiding a payment rolls back membership days]]: Voiding a desk payment now atomically subtracts that plan's days from the member's expiry (and expires them if 0 days remain).

- [[2026-12-15 Optional session_date on TrainerSession]]: Added nullable `session_date` on `TrainerSession` with `has_trainer_session_date_column()` deferral guard, date-synced weekday matching, and class dropdown picker.

- [[2026-12-15 Trainer config bookings and capacity rules]]: Added standardized specializations multi-select, structured availability/hours, 1-on-1 vs Group session types, separated roster vs session capacity, coaching status vs account access, and DB-backed `SessionBooking` with overlap/capacity validation.