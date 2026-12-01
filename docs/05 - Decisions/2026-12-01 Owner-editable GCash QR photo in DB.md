---
date: 2026-12-01
status: accepted
tags: [decision]
---
# Owner-editable GCash QR photo in DB
- Decision: Store an Owner-uploaded GCash QR photo as a base64 data URL (`data:image/png|jpeg|webp;base64,...`, max 1.35M chars) in `finance.GcashQrSetting` (with `""` falling back to the bundled `web/img/gcash-qr.jpg`), editable only via `StaffGcashQrView` (`IsActiveOwner`) in Settings and read by portals via `GET /api/gcash-qr/`.
- Reason: ProFit runs on Vercel serverless without a persistent local filesystem, so overwriting `web/img/gcash-qr.jpg` on disk would not persist across deploys or instances. Reusing the existing base64 data URL pattern (`User.avatar_data`, `MemberProfile.photo_data`) keeps everything inside PostgreSQL on the free tier.
- Trade-offs: Images must be under ~900 KB (PNG/JPG/WebP) and require applying migration `finance/0006` plus enabling RLS with no policies on `finance_gcashqrsetting` in Supabase.
- Evidence: `apps/finance/models.py`, `apps/finance/migrations/0006_gcashqrsetting.py`, `apps/finance/services.py`, `api/plans.py`, `api/urls.py`, `web/settings.html`, `web/settings.js`, `web/api.js`, `web/member-home.html`, `web/payments.html`, `apps/finance/tests/test_gcash_qr.py`.

## Related
- [[Unknown Member photo is a base64 data URL]]
- [[2026-11-22 Owner-editable membership plan prices in Settings]]
