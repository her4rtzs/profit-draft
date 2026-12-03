# System Walkthrough Progress

Checklist of chunks to analyze and document in `docs/06 - System Walkthrough/`.

## Chunks

- [x] 1. Project map + config (`manage.py`, `profit/`, deploy, env var NAMES, `requirements.txt`, `pyproject.toml`, `vercel.json`) → `Files/profit-config.md`
- [x] 2. `apps/accounts/` (auth, OTP, Google sign-in, roles/RBAC, activity log, email backends, management commands, migrations, tests) → `Files/apps-accounts.md`
- [x] 3. `apps/membership/`, `apps/billing/`, `apps/finance/` → `Files/apps-membership.md`, `Files/apps-billing.md`, `Files/apps-finance.md`
- [x] 4. `apps/trainers/`, `apps/notifications/`, `apps/announcements/` → `Files/apps-trainers.md`, `Files/apps-notifications.md`, `Files/apps-announcements.md`
- [x] 5. `api/` (all endpoints, serializers, permissions, urls, tests) → `Files/api.md`
- [x] 6. `templates/`, `components/`, `static/` → `Files/templates-components-static.md`
- [ ] 7. `web/` shared JS, assets JS, CSS catalog, manifest/sw, and portal pages (member, staff, cashier, trainer, public/auth) → `Files/web-shared-js.md`, `Files/web-css-and-pwa.md`, `Files/web-pages-staff-cashier.md`, `Files/web-pages-member.md`, `Files/web-pages-trainer.md`, `Files/web-pages-public-auth.md`
- [ ] 8. `supabase/` SQL and scheduled jobs → `Files/supabase.md`
- [ ] 9. Synthesis: `00 - Walkthrough Index.md`, `01 - Architecture.md`, `02 - User Flows.md`, `03 - Data and API.md`, `04 - Setup and Config.md`, `05 - Gaps and Risks.md`
- [ ] 10. Verification: `git status` check + append entry to `PROJECT-LOG.md`
