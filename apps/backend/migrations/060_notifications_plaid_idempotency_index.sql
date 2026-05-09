-- Migration 060: Partial unique index for race-safe Plaid notification idempotency
--
-- Problem
-- -------
-- The three Plaid notification creators in
-- apps/backend/src/repositories/notification.repository.ts use a
-- check-then-insert pattern: SELECT for an existing unread row, then INSERT
-- if none exists. The two operations are not atomic, so two concurrent Plaid
-- webhook deliveries (Plaid retries are at-least-once) can both observe an
-- empty SELECT and both INSERT, producing duplicate inbox rows for the same
-- recovery event.
--
-- See the P2 finding in
-- docs/code-reviews/2026-05-07-plaid-pending-changes-review.md.
--
-- Fix
-- ---
-- Add a partial unique index that closes the race at the database boundary.
-- The repository code can then use INSERT ... ON CONFLICT DO NOTHING and
-- rely on PostgreSQL to enforce single-row uniqueness atomically across
-- concurrent transactions.
--
-- Why deduplication runs first
-- ----------------------------
-- The bug this index closes is exactly the one that may have been creating
-- duplicates in production. Any unread duplicates that already exist would
-- prevent CREATE UNIQUE INDEX from succeeding and would block the deploy.
-- The dedup CTE below collapses any existing unread duplicates per
-- (user_id, type, data->>'itemId') tuple by keeping the most-recently-
-- created row and marking older rows as read+actioned (which removes them
-- from the partial index's WHERE clause without losing the audit trail).
-- This is intentionally non-destructive: no rows are deleted, the inbox
-- effect is identical to the user having read the older copy, and the
-- index can then be created safely.
--
-- Idempotent: dedup uses NOW() against the older rows; re-running the
-- migration is a no-op once the index exists. The CREATE UNIQUE INDEX
-- IF NOT EXISTS clause is the second layer of idempotency.
--
-- Index design
-- ------------
-- The index keys on (user_id, type, (data->>'itemId')) and is partial on
-- WHERE read_at IS NULL. Notification types that do not carry an `itemId`
-- in `data` (budget_invite, access_changed, theme_published, etc.) have a
-- NULL value for the expression, and PostgreSQL's default unique-index
-- semantics treat NULLs as distinct, so multiple unread non-itemId
-- notifications can coexist. In practice today only the three Plaid types
-- (plaid_reauth_required, plaid_consent_expiring, plaid_connection_restored)
-- carry `itemId`, so this index gives them race-safe uniqueness without
-- changing behavior for any other type.
--
-- A future notification type that adopts `itemId` in `data` will inherit
-- the same protection. Authors of future types that should NOT have this
-- protection (an unlikely case) can either avoid using `itemId` as a key
-- name or extend this migration's predicate.
--
-- Why not a CHECK constraint or trigger
-- ------------------------------------
-- A CHECK cannot reference other rows, and a BEFORE INSERT trigger would
-- have to take a row lock to be race-safe, which adds operational cost. A
-- partial unique index is the standard PostgreSQL idiom for this shape and
-- is matched by ON CONFLICT inference at the call site.

-- Step 1: Collapse any existing unread duplicates so the unique index can
-- be created without aborting. Mark older copies read+actioned so they
-- drop out of the partial index's WHERE clause; keep the most-recent copy
-- as the canonical unread row.
WITH ranked AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY user_id, type, (data->>'itemId')
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM notifications
  WHERE read_at IS NULL
    AND data ? 'itemId'
)
UPDATE notifications n
SET
  read_at = NOW(),
  actioned_at = COALESCE(n.actioned_at, NOW())
FROM ranked
WHERE n.id = ranked.id
  AND ranked.rn > 1;

-- Step 2: Now safe to create the unique index.
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unread_item_unique
  ON notifications (user_id, type, (data->>'itemId'))
  WHERE read_at IS NULL;

COMMENT ON INDEX idx_notifications_unread_item_unique IS
  'Race-safe idempotency for notifications keyed by (user_id, type, itemId). '
  'Used by Plaid notification creators; rows without an itemId in data have '
  'a NULL value and remain non-conflicting, so non-Plaid notification types '
  'are unaffected.';
