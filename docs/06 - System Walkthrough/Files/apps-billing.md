# `apps/billing/` — Subscriptions, GCash Payment Claims & Legacy Payment History

Module 2 of ProFit: holds the retired PayMongo history models (`Subscription`, `Payment`, `WebhookEvent`, `PendingSignup`) kept read-only for financial history, plus the active GCash `PaymentClaim` model submitted by members and reviewed by Owner/Cashier.

---

## `apps/billing/apps.py` & `apps/billing/admin.py`
- **`apps.py` (`apps/billing/apps.py:4-6`):** `BillingConfig` (`name = "apps.billing"`, `label = "billing"`).
- **`admin.py` (`apps/billing/admin.py:6-23`):** Registers `SubscriptionAdmin`, `PaymentAdmin`, and `WebhookEventAdmin`. (**Note:** `PaymentClaim` is not registered in Django admin.)

---

## `apps/billing/models.py`
- **Depends on:** `settings.AUTH_USER_MODEL`, `"membership.MemberProfile"`.
- **Used by:** `apps/billing/services.py`, `apps/finance/services.py`, `apps/accounts/activity.py`, `api/claims.py`, `api/staff_claims.py`, `api/member.py`, `api/staff.py`.

### `Subscription(models.Model)` (`apps/billing/models.py:13-37`)
- **Purpose:** Legacy subscription record (stub from PayMongo era).
- **Fields:** `member` (FK `MemberProfile`, `CASCADE`, `related_name="subscriptions"`), `plan` (`CharField(20)`), `amount_centavos` (`PositiveIntegerField`), `status` (`PENDING`/`ACTIVE`/`EXPIRED`), `created_at`, `updated_at`.

### `Payment(models.Model)` (`apps/billing/models.py:40-68`)
- **Purpose:** Read-only historical online payment row from the retired PayMongo gateway.
- **Fields:** `subscription` (FK `Subscription`, `CASCADE`, `related_name="payments"`), `amount_centavos` (`PositiveIntegerField`), `status` (`PENDING`/`PAID`/`FAILED`), `paymongo_payment_id` (`CharField(255, unique=True, db_index=True)`), `created_at`, `updated_at`.

### `PaymentClaim(models.Model)` (`apps/billing/models.py:71-131`)
- **Purpose:** Member-submitted GCash payment awaiting staff/admin review.
- **Status enum (`PaymentClaim.Status`):** `pending_review`, `approved`, `rejected`.
- **Fields:**
  - `member`: FK `MemberProfile`, `PROTECT`, `related_name="payment_claims"`
  - `plan`: `CharField(20, blank=True, default="")`
  - `amount_centavos`: `PositiveIntegerField` (always computed server-side)
  - `method`: `CharField(10)`, only choice `"GCASH"`
  - `reference_number`: `CharField(64)`
  - `proof_link`: `URLField(500)` (Google Drive/Docs https link)
  - `status`: `CharField(20)`, default `pending_review`
  - `reviewed_by`: nullable FK `AUTH_USER_MODEL`, `PROTECT`, `related_name="reviewed_payment_claims"`
  - `reviewed_at`: nullable `DateTimeField`
  - `reject_reason`: `TextField(blank=True, default="")`
  - `created_at`: `DateTimeField(auto_now_add=True)`
- **Constraints:** Conditional `UniqueConstraint` `unique_active_claim_reference` on `reference_number` where `status__in=("pending_review", "approved")` (rejected claims allow resubmission of the same reference).
- **Method `save(self, *args, **kwargs)` (`apps/billing/models.py:128-131`):** Strips spaces from `reference_number` before saving.

### `WebhookEvent(models.Model)` (`apps/billing/models.py:134-159`)
- **Purpose:** Read-only historical ledger of inbound PayMongo webhook events.
- **Fields:** `event_id` (unique `CharField(255)`), `received_at`, `status` (`PROCESSED`, `UNKNOWN_PAYMENT`, `IGNORED`).

### `PendingSignup(models.Model)` (`apps/billing/models.py:162-179`)
- **Purpose:** Read-only legacy pay-first signup table (no longer created after PayMongo removal).
- **Fields:** `checkout_session_id` (unique), `token` (nullable unique), `name`, `email`, `phone`, `plan`, `password_hash`, `completed`, `created_at`.

---

## `apps/billing/services.py`
- **Purpose:** Legacy status/activation helpers for historical `Payment` rows (no external API calls). Note that active GCash claim creation and staff approval/rejection live in `api/claims.py` and `api/staff_claims.py` rather than `apps/billing/services.py`.
- **Depends on:** `apps/membership.models.MemberProfile`, `apps/membership.services.renew_member`, `apps/notifications`.
- **Functions:**
  - `mark_payment_paid(payment)` (`apps/billing/services.py:17-24`): Marks `PENDING` payment `PAID`; no-ops if already `PAID` or `FAILED`.
  - `mark_payment_failed(payment)` (`apps/billing/services.py:27-34`): Marks `PENDING` payment `FAILED`; no-ops if already `PAID` or `FAILED`.
  - `activate_paid_payment(payment)` (`apps/billing/services.py:37-63`): Locks `MemberProfile`, stacks renewal on `member.expiry_date` if still active via `renew_member`, marks `Subscription.ACTIVE`, and sends an in-app `Notification` (note: passes `link="member-home.html"`).

---

## Migrations & Tests
- **Migrations (`apps/billing/migrations/`):**
  - `0001_initial.py`: Creates `WebhookEvent`, `Subscription`, and `Payment`.
  - `0002_subscription_plan.py`: Adds `Subscription.plan`.
  - `0003_pendingsignup.py`: Creates `PendingSignup`.
  - `0004_pendingsignup_token.py`: Adds `PendingSignup.token`.
  - `0005_paymentclaim.py`: Creates `PaymentClaim` with conditional `unique_active_claim_reference`.
  - `0006_paymentclaim_plan.py`: Adds `PaymentClaim.plan`.
- **Tests (`apps/billing/tests/`):** `test_checkout.py` (free trial signup), `test_claim_model.py`, `test_claim_api.py`, `test_claim_review.py`, `test_services.py`.
