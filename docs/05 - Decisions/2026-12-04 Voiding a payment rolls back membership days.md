---
date: 2026-12-04
status: accepted
tags: [decision]
---
# Voiding a payment rolls back membership days
- Decision: When the Owner voids a settled desk payment (`void_desk_payment`), atomically subtract that plan's duration (`PLAN_DAYS[plan]`, e.g. 30 days for Monthly, 1 day for Daily, 90 for Quarterly, 365 for Annual) from `MemberProfile.expiry_date` via `apps.membership.services.rollback_membership_days`. If an `ACTIVE` member's rolled-back expiry falls on or before today (0 days left), transition their `membership_status` to `EXPIRED`.
- Reason: Voiding a mistake payment (such as a duplicate ₱800 monthly entry) should also reverse the subscription days it granted, rather than leaving free days on the member's account. Keeping the rollback in `apps/membership/services.py` inside the same `transaction.atomic()` block guarantees payment status and membership expiry never drift apart, and double-void protection prevents subtracting days twice.
- Trade-offs: Subtracting `PLAN_DAYS[plan]` assumes the voided payment originally extended the member by its standard plan length. If an owner manually adjusted a member's expiry date in between, the rollback still subtracts the exact plan duration rather than reconstructing historical snapshots.
- Evidence: `apps/membership/services.py`, `apps/finance/services.py`, `apps/finance/tests/test_payment_edit.py`, `web/pages.js`, `web/payments.html`.

## Related
- [[System Architecture]]
