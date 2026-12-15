---
date: 2026-12-15
status: accepted
tags: [decision]
---
# Trainer config bookings and capacity rules
- Decision: Add standardized `specializations` (`JSONField`), structured availability (`available_days`, `available_start`, `available_end`), training mode flags (`offers_one_on_one`, `offers_group`), separated `session_capacity` vs `max_members` on `TrainerProfile`; add `session_type` and `status` on `TrainerSession`; and add `trainers.SessionBooking` (`0006_trainerprofile_available_days_and_more`) with a `RunPython` backfill preserving existing specializations.
- Reason: Free-text specializations caused duplicates (`HIIT` vs `Hiit`), overall roster limits were conflated with per-session limits, inactive coaching status needed to keep portal login separate from deactivated accounts, and client-only bookings could not block overlapping appointments or enforce 1-on-1 vs group capacity server-side.
- Trade-offs: Introducing `trainers_sessionbooking` adds a `public` schema table that requires RLS enabled with no policies in Supabase, and trainers whose specializations have not been assigned by the Owner cannot add classes in the Trainer schedule dropdown until the Owner assigns at least one specialization.
- Evidence: `apps/trainers/models.py`, `apps/trainers/migrations/0006_trainerprofile_available_days_and_more.py`, `apps/trainers/services.py`, `api/trainers.py`, `api/urls.py`, `web/trainers.html`, `web/trainers-staff.js`, `web/dashboard.css`, `web/trainer/schedule.html`, `web/member-tabs.js`, `web/member-home.html`, `apps/trainers/tests/test_trainers.py`; `python manage.py check` and `python manage.py test apps.trainers apps.membership.tests.test_name_phone_and_cashiers profit.tests.test_mobile_css profit.tests.test_installable` passed (59/59 tests OK).

## Related
- [[2026-12-15 Optional session_date on TrainerSession]]
- [[2026-11-26 Database-backed trainer schedule and real API errors]]
- [[System Architecture]]
