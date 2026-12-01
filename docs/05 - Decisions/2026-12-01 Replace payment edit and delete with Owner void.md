---
date: 2026-12-01
status: accepted
tags: [decision]
---
# Replace payment edit and delete with Owner void
- Decision: Remove `PATCH` and `DELETE` on `/api/staff/payments/<id>/`, add `status` (`paid`/`voided`), `void_reason`, `voided_by`, and `voided_at` to `finance.ManualPayment`, expose Owner-only `POST /api/staff/payments/<id>/void/`, exclude `voided` rows from all revenue/dashboard totals and GCash reference uniqueness checks, and replace the Edit/Delete modals in `web/payments.html` with an Owner-only Void modal requiring a reason.
- Reason: `AGENTS.md` and `Architecture.md` require that old payment rows are never edited or deleted and that mistakes are fixed by marking `voided` with a reason and recording a new payment, preserving an immutable financial audit trail.
- Trade-offs: Correcting a typo in a desk payment now takes two steps (void the wrong record with a reason, then record a new payment), and voided rows remain visible (badged `Voided`) in Payment History instead of disappearing.
- Evidence: `apps/finance/models.py`, `apps/finance/migrations/0005_remove_manualpayment_unique_desk_gcash_reference_and_more.py`, `apps/finance/services.py`, `api/serializers.py`, `api/staff.py`, `api/urls.py`, `web/payments.html`, `web/pages.js`, `web/data.js`, `web/chart-periods.js`, `web/sidebar.js`, `apps/finance/tests/test_payment_edit.py`.

## Related
- [[Unknown Desk payments live in ManualPayment]]
- [[2026-11-21 Cash and GCash only at the desk]]
