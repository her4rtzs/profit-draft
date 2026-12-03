# `apps/finance/` — Desk Payments, Plan Prices, GCash QR & Revenue Analytics

Module 3 of ProFit: manages front-desk payments (`ManualPayment`), Owner-configurable plan prices (`PlanPrice`), Owner-configurable GCash QR code (`GcashQrSetting`), legacy `TransactionRecord` stub, monthly summaries, and chart revenue analytics.

---

## `apps/finance/apps.py` & `apps/finance/admin.py`
- **`apps.py` (`apps/finance/apps.py:4-6`):** `FinanceConfig` (`name = "apps.finance"`, `label = "finance"`).
- **`admin.py` (`apps/finance/admin.py:6-9`):** Registers `TransactionRecordAdmin`. (`ManualPayment`, `PlanPrice`, and `GcashQrSetting` are not registered in Django admin.)

---

## `apps/finance/models.py`
- **Depends on:** `settings.AUTH_USER_MODEL`, `"billing.Payment"`, `"membership.MemberProfile"`.
- **Used by:** `apps/finance/services.py`, `api/staff.py`, `api/plans.py`, `api/cashiers.py`.

### `TransactionRecord(models.Model)` (`apps/finance/models.py:12-24`)
- **Fields:** `payment` (FK `billing.Payment`, `CASCADE`), `amount_centavos`, `recorded_at`. Legacy stub linking `billing.Payment` to finance.

### `ManualPayment(models.Model)` (`apps/finance/models.py:27-98`)
- **Enums:**
  - `Plan`: `monthly`, `quarterly`, `annual` (**Gap:** `daily` is missing from `Plan.choices`, though `services.py` supports `"daily"`.)
  - `Method`: `CASH`, `GCASH`
  - `Status`: `paid`, `voided`
- **Fields:**
  - `member`: FK `membership.MemberProfile`, `PROTECT`, `related_name="manual_payments"`
  - `plan`: `CharField(20, choices=Plan.choices)`
  - `method`: `CharField(20, choices=Method.choices)`
  - `amount_centavos`: `PositiveIntegerField`
  - `reference_number`: `CharField(64, null=True, blank=True)`
  - `paid_on`: `DateField`
  - `status`: `CharField(20, choices=Status.choices, default=Status.PAID)`
  - `void_reason`: `CharField(300, blank=True, default="")`
  - `voided_by`: nullable FK `AUTH_USER_MODEL`, `SET_NULL`
  - `voided_at`: nullable `DateTimeField`
  - `recorded_by`: nullable FK `AUTH_USER_MODEL`, `SET_NULL`
  - `created_at`: `DateTimeField(auto_now_add=True)`
- **Constraints:** Conditional `UniqueConstraint` `unique_desk_gcash_reference` on `reference_number` where `method="GCASH"`, `status="paid"`, and `reference_number != ""`. (Voided payments release the reference number for reuse.)
- **Method `save(self, *args, **kwargs)` (`apps/finance/models.py:95-98`):** Strips spaces from `reference_number`.

### `PlanPrice(models.Model)` (`apps/finance/models.py:101-116`)
- **Fields:** `plan` (`CharField(20, unique=True)`), `price_centavos` (`PositiveIntegerField`), `updated_by` (nullable FK `User`, `SET_NULL`), `updated_at` (`auto_now=True`).

### `GcashQrSetting(models.Model)` (`apps/finance/models.py:119-133`)
- **Fields:** `image_data` (`TextField(blank=True, default="")` — base64 data URL), `updated_by` (nullable FK `User`, `SET_NULL`), `updated_at` (`auto_now=True`).

---

## `apps/finance/services.py`
- **Purpose:** Server-side plan prices, GCash reference normalization/uniqueness, desk payment recording + membership renewal, voiding payments, monthly totals, revenue chart aggregation, and GCash QR storage.
- **Constants (`apps/finance/services.py:21-33, 56, 484-490`):**
  - `PLAN_PRICE_CENTAVOS = {"daily": 8_000, "monthly": 80_000, "quarterly": 210_000, "annual": 750_000}`
  - `PLAN_DAYS = {"daily": 1, "monthly": 30, "quarterly": 90, "annual": 365}`
  - `GCASH_REFERENCE_RE = re.compile(r"^\d{10,13}$")`
  - `_MAX_QR_DATA_URL_LEN = 1_350_000`, `_ALLOWED_QR_PREFIXES` (PNG/JPEG/JPG/WebP base64).

### Functions in `apps/finance/services.py`
1. `get_plan_prices_centavos() -> dict` (`apps/finance/services.py:36-45`): Returns defaults overridden by any positive `PlanPrice` rows in DB (gracefully handles `DatabaseError`).
2. `get_plan_price_centavos(plan) -> int` (`apps/finance/services.py:48-53`): Returns live price in centavos or raises `ValidationError("Unknown plan.")`.
3. `normalize_gcash_reference(raw) -> str` (`apps/finance/services.py:59-66`): Removes spaces and requires 10–13 digits.
4. `has_manual_payment_void_columns() -> bool` (`apps/finance/services.py:72-94`): DB-keyed schema cache checking whether `ManualPayment.status` exists (pre-`finance/0005` safety).
5. `manual_payments_qs(queryset=None, *, active_only=False)` (`apps/finance/services.py:97-102`): Filters `status=PAID` when `active_only=True` if migrated, or defers void columns if pre-migration.
6. `reference_in_use(reference) -> bool` (`apps/finance/services.py:105-115`): Checks `PaymentClaim` (`pending_review`/`approved`) and active `ManualPayment` (`GCASH`, `paid`).
7. `void_desk_payment(*, payment, voided_by, reason) -> ManualPayment` (`apps/finance/services.py:118-139`): Validates non-empty reason (<=300 chars), locks row with `select_for_update()`, prevents double-voiding, sets `status=VOIDED`, `void_reason`, `voided_by`, `voided_at` without modifying membership expiry.
8. `update_plan_prices(prices_pesos, *, updated_by=None) -> dict` (`apps/finance/services.py:142-165`): Validates whole peso ints (`1..500_000`) per known plan and `update_or_create`s `PlanPrice` rows atomically.
9. `_approved_claims()` (`apps/finance/services.py:168-174`): Returns `PaymentClaim` queryset with `status=APPROVED` and `reviewed_at__isnull=False`.
10. `record_desk_payment(*, member, plan, method, recorded_by, paid_on=None, reference_number=None) -> ManualPayment` (`apps/finance/services.py:177-221`): Validates plan, method (`CASH`/`GCASH`), and GCash reference uniqueness. Inside `transaction.atomic()`, locks `MemberProfile`, stacks `start = expiry_date` if `expiry_date >= today` else `today`, creates `ManualPayment` at `get_plan_price_centavos(plan)`, calls `renew_member(...)`, refreshes profile, and sends an in-app `Notification` (`link="member-home.html"`).
11. `monthly_summary(year, month) -> dict` (`apps/finance/services.py:224-267`): Aggregates settled `ManualPayment` (`paid_on`), historical `billing.Payment` (`PAID`, `created_at`), and approved `PaymentClaim` (`reviewed_at`) for the month. Returns `total_centavos`, `desk_centavos`, `online_centavos`, `claim_centavos`, `payment_count`, `by_method`, and `by_plan` (note: `by_plan` only aggregates `desk`).
12. `revenue_analytics(*, period="month", year=None, anchor_date=None, offset=0) -> dict` (`apps/finance/services.py:270-481`): Aggregates settled `ManualPayment` + `OnlinePayment` + `_approved_claims()` into chart buckets across `"month"` (12 months of `year`), `"year"` (5-year window), `"week"` (7 days Mon–Sun), or `"days"` (14-day window), returning PHP floats, formatted strings, `total`, `peak`, and `empty`.
13. `get_gcash_qr_data() -> str` (`apps/finance/services.py:493-501`) & `update_gcash_qr(image_data, *, updated_by=None) -> str` (`apps/finance/services.py:504-530`): Reads or updates `GcashQrSetting(pk=1)` validating MIME prefix and max length `1,350,000` chars.

---

## `apps/finance/views.py` & `urls.py`
- **`views.py` (`apps/finance/views.py:14-17`):** `financial_dashboard(request)` (`@role_required(can_view_financials)`) renders `templates/finance/dashboard.html`.
- **`urls.py` (`/finance/`):** `""` → `views.financial_dashboard`.

---

## Migrations & Tests
- **Migrations (`apps/finance/migrations/`):**
  - `0001_initial.py`: Creates `TransactionRecord`.
  - `0002_manualpayment.py`: Creates `ManualPayment` (initially with `CASH`/`GCASH`/`BANK`).
  - `0003_manualpayment_reference_number_and_more.py`: Adds `reference_number`, removes `BANK` choice, adds `unique_desk_gcash_reference`.
  - `0004_planprice.py`: Creates `PlanPrice`.
  - `0005_remove_manualpayment_unique_desk_gcash_reference_and_more.py`: Adds `status`, `void_reason`, `voided_at`, `voided_by`, and updates `unique_desk_gcash_reference` to require `status="paid"`.
  - `0006_gcashqrsetting.py`: Creates `GcashQrSetting`.
- **Tests (`apps/finance/tests/`):** `test_claim_dashboard.py`, `test_dashboard.py`, `test_gcash_qr.py`, `test_payment_edit.py`, `test_payments_api.py`.
