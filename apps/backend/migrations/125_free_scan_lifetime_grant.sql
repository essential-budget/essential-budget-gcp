-- Migration 125: Lifetime free-scan grant epoch (v2 pricing, D1/D2).
--
-- The free receipt-scan allowance stops refreshing monthly: every free
-- account holds ONE lifetime grant of RECEIPT_QUOTA_FREE_LIFETIME scans (and
-- RECEIPT_SCAN_ATTEMPT_CAP_FREE parse attempts), counted from a per-user
-- grant epoch against the receipt_scan_usage ledger:
--
--   scans    = ledger rows in ('P','C') with created_at >= free_scan_grant_at
--   attempts = ledger rows in ('P','C','F') with created_at >= free_scan_grant_at
--
-- ('H' held rows never parsed, so they consume neither.)
--
-- D2: existing accounts get a FRESH grant of 10 when this ships - the column
-- default is evaluated at migration time for existing rows, so their grant
-- epoch is the migration moment and historical scans (ledger rows created
-- before it) do not count against the new allowance. New sign-ups get their
-- row-insert time (sign-up) as the epoch.
--
-- Idempotent: ADD COLUMN IF NOT EXISTS.

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS free_scan_grant_at timestamptz NOT NULL DEFAULT now();

COMMENT ON COLUMN public.users.free_scan_grant_at IS
  'Epoch of the user''s lifetime free receipt-scan grant (v2 pricing D1/D2). Free-tier scan and attempt counts read receipt_scan_usage rows at/after this instant; it is set once (sign-up, or the migration-125 moment for pre-existing accounts) and never advances.';

-- users grants are table-level (base schema), so the new column is already
-- covered by the existing OWNER TO db_owner + GRANT ... ON users TO db_app;
-- no new objects are created here (same pattern as migration 123).
