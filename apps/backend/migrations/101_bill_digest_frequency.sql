-- Migration 101: bill-due digest cadence settings.
--
-- Replaces the lead-time control (bill_lead_days) with a frequency model:
--   - digest_frequency: 'daily' (bills due in the next 2 days, sent each day)
--     or 'weekly' (bills due in the next 7 days, sent once a week).
--   - digest_weekday: the weekday a weekly digest is sent (0=Sun..6=Sat).
--   - include_past_due: opt in to also surface unpaid bills up to 30 days
--     overdue (off by default to avoid noise for users who do not resolve
--     bills in the planner).
--
-- See apps/backend/src/jobs/bill-due-digest.job.ts. The table is already owned
-- by db_owner with db_app CRUD grants (migration 067), so altering it needs no
-- ownership or grant changes.

ALTER TABLE notification_prefs
  ADD COLUMN IF NOT EXISTS digest_frequency text NOT NULL DEFAULT 'daily'
    CHECK (digest_frequency IN ('daily', 'weekly')),
  ADD COLUMN IF NOT EXISTS digest_weekday integer NOT NULL DEFAULT 1
    CHECK (digest_weekday BETWEEN 0 AND 6),
  ADD COLUMN IF NOT EXISTS include_past_due boolean NOT NULL DEFAULT false;

-- The old lead-time control no longer exists; existing users default to daily.
ALTER TABLE notification_prefs DROP COLUMN IF EXISTS bill_lead_days;
