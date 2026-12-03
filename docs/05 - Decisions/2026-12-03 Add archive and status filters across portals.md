---
date: 2026-12-03
status: accepted
tags: [decision]
---
# Add archive and status filters across portals
- Decision: Keep all deactivated members/cashiers and voided/rejected/pending payments permanently in the database, and add status/archive filters across Members, Subscription Monitor, Cashiers, Payments, and Reports (with deactivated accounts hidden by default on Members, Cashiers, and Subscription Monitor, and settled-only default on Reports).
- Reason: Matches Golden Rule 10 and the payment rules (never delete records or count pending/rejected/voided rows in revenue) while letting staff keep everyday lists uncluttered and inspect archived/deactivated rows in one click.
- Trade-offs: `GET /api/staff/claims/` gained an optional `?status=` parameter (`pending_review` default unchanged, plus `approved`, `rejected`, `all`), and Reports fetches `/api/staff/claims/?status=all` in the browser so settled approved GCash payments appear alongside desk payments without duplicating them in `/api/staff/payments/`.
- Evidence: Modified `api/staff_claims.py`, `apps/billing/tests/test_claim_review.py`, `web/members.html`, `web/members.js`, `web/members-ui.css`, `web/cashiers.html`, `web/cashiers.js`, `web/payments.html`, `web/payments-review.js`, `web/reports.html`, `web/pages.js`, `web/sw.js`, `ROADMAP.md`. `manage.py check` passed (1 pre-existing staticfiles warning). Full test suite ran 356 tests: 354 passed, 2 pre-existing failures (`test_first_login_gate_blocks_dashboard_until_otp_and_consent_complete` and `test_review_table_shows_plan_and_opens_proof_safely` checking pre-existing `>Open proof</button>` markup). `ruff` is not installed in this environment.

## Related
- [[2026-12-01 Replace payment edit and delete with Owner void]]
- [[2026-12-02 Member account deactivation request via Owner notification]]
