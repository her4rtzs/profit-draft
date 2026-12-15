---
date: 2026-12-15
status: accepted
tags: [decision]
---
# Optional session_date on TrainerSession
- Decision: Add a nullable `session_date` (`DateField(null=True, blank=True)`) to `trainers.TrainerSession` (migration `0005_trainersession_session_date`), sync `day_of_week` from `session_date` when a date is supplied, filter `today_sessions` and member timetable matching by exact date when `session_date` is set (falling back to recurring `day_of_week` when null), and guard queries with `has_trainer_session_date_column()` in `apps/trainers/services.py`.
- Reason: Trainers need to pick a specific date alongside the day of week for scheduled classes without breaking existing recurring weekly classes or causing HTTP 500 errors if code deploys before `migrate` runs.
- Trade-offs: Recurring classes with `session_date = None` still match every week for backward compatibility, and `0005_trainersession_session_date` must be applied with `python manage.py migrate` on Dev and Prod for specific dates to persist in the database.
- Evidence: `apps/trainers/models.py`, `apps/trainers/migrations/0005_trainersession_session_date.py`, `apps/trainers/services.py`, `api/trainers.py`, `web/trainer/schedule.html`, `web/trainer/index.html`, `web/member-tabs.js`, `apps/trainers/tests/test_trainers.py`; `python manage.py test apps.membership apps.trainers profit.tests.test_mobile_css profit.tests.test_installable` passed (100/100 tests OK).

## Related
- [[2026-11-26 Database-backed trainer schedule and real API errors]]
- [[System Architecture]]
