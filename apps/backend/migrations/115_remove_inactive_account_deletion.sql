-- ============================================================================
-- 115: Remove automated inactive-account deletion (D-020, owner decision)
-- ============================================================================
-- Owner decision (2026-07-29): the app never deletes an account on its own.
-- The nightly inactive-accounts cron (warn at 12 months of no sign-ins,
-- delete 30 days later) was removed: its Cloud Scheduler job was deleted,
-- its route and job code are gone, and this migration drops the warning
-- stamp that existed only for it. Production logs confirmed the job never
-- warned or deleted any account before removal. Account deletion remains
-- user-initiated only (plus the geo-blocking signup guard).

ALTER TABLE users
  DROP COLUMN IF EXISTS deletion_warning_sent_at;
