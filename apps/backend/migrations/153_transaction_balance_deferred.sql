-- A live receipt confirm posts its transactions before the bank charge
-- exists. balance_applied = false already means "never apply this" (sync
-- backfill and a txHash bank match). Null means the row is not a stamped
-- receipt posting. Deferred rows need their own column so resolve and
-- "Don't add again" can apply them later without touching inert rows.
--
-- No backfill: existing false and null rows stay inert.

ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS balance_deferred boolean NOT NULL DEFAULT false;
