---
date: 2026-12-03
status: accepted
tags: [decision]
---
# Offline resume IndexedDB queue and drafts
- Decision: Persist each signed-in user's last visited portal route (path + query + hash) and form drafts (diary/activity, weight/health/goals, personal plan activities, profile, trainer schedule/notes) in per-user `localStorage`, add `POST /api/auth/refresh/` while keeping Django's 3-day `SESSION_COOKIE_AGE` and `SESSION_SAVE_EVERY_REQUEST = False`, format the offline GET banner as `Offline, last updated <time>`, and queue offline check-ins, weight logs, and activities in IndexedDB (`profit_offline_v1`) with `Pending sync` badges and automatic flush on reconnect; keep sign-in, sign-up, and all cash/GCash payment flows strictly online.
- Reason: Installed PWA users and mobile visitors lose progress when switching apps, backing out, or waking offline. Keeping `SESSION_SAVE_EVERY_REQUEST = False` preserves ProFit's serverless database efficiency and session-lifetime guarantees while explicit `/api/auth/refresh/` + cached session snapshots keep users signed in across app closes and device restarts.
- Trade-offs: Diary photos and detailed diary text remain local browser IndexedDB/localStorage records until future member cloud sync is added; check-in and weight changes queue in IndexedDB and sync to Django on reconnect. Client storage size grows modestly within per-user caps and is wiped on sign-out.
- Evidence: `api/auth.py`, `api/urls.py`, `web/api.js`, `web/auth.js`, `web/welcome.html`, `web/login.html`, `web/join.html`, `web/member-home.html`, `web/member-tabs.js`, `web/pages.js`, `web/trainer/attendance.html`, `web/trainer/schedule.html`; verified with `python manage.py check` and `DATABASE_URL="sqlite:///:memory:" python manage.py test profit.tests.test_installable apps.notifications apps.accounts.tests.test_session_lifetime` (32/32 OK).

## Related
- [[2026-11-27 Safe offline read mode with auto-refresh and logout wipe]]
- [[Unknown Session and CSRF auth only]]
