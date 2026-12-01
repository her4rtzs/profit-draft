---
date: 2026-12-02
status: accepted
tags: [decision]
---
# Member account deactivation request via Owner notification
- Decision: Add `POST /api/member/deactivation-request/` (`TrialAllowedMemberAccess`, `MEMBER` role only) and a **Request account deactivation** button/modal under Member **Settings → My Data** that notifies all active Owners (linking to `/members?q=M...`) and sends a confirmation notification to the member, without deleting or self-deactivating the account.
- Reason: Golden Rule 10 requires that users and members are never deleted (only deactivated via `is_active = False`) so Financial Dashboard payment and attendance history remain intact. Routing requests through the existing `apps.notifications` service requires zero new database tables or migrations and keeps deactivation under Owner review.
- Trade-offs: Deactivation is not instant self-service; the Owner must click the notification and deactivate the member in `/members`.
- Evidence: `api/member.py`, `api/urls.py`, `web/member-tabs.js`, `web/member-home.html`, `api/tests_member_portal.py`.

## Related
- [[2026-11-15 Notifications server-synced, not seeded]]
