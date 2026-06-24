-- Migration 090: Durable storage-deletion outbox (Fix A,
-- 2026-06-21-receipt-storage-and-contribution-integrity.md).
--
-- Receipt image/PDF objects live in GCS at receipts/{budgetId}/{receiptId}*,
-- but a budget / receipt / account delete is a Postgres cascade that does NOT
-- touch Storage. Today cleanup is a post-commit fire-and-forget call plus a
-- weekly orphan sweep, so a crash or GCS outage between commit and the delete
-- call loses the in-memory task list; those objects then wait up to a week for
-- the sweep (and are permanent if the sweep is not actually scheduled).
--
-- Cross-system atomicity (Postgres + GCS) is impossible, so the guarantee is
-- "no PERMANENT orphans", achieved by durability + retry rather than atomicity:
-- every delete path enqueues the DERIVED object paths into this outbox in the
-- SAME transaction as the row delete (commit or roll back together), and a cron
-- drains it against Storage, removing a row only once Storage confirms the
-- object is gone. Mirrors shared_price_contribution_queue (migration 086): a
-- queue table with ON CONFLICT idempotency, drained by a job, with a per-row
-- attempts counter for backoff and a poison-pill cap.

CREATE TABLE IF NOT EXISTS pending_storage_deletions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    object_path     text NOT NULL UNIQUE,   -- canonical receipts/{budget}/{receipt}* path
    enqueued_at     timestamptz NOT NULL DEFAULT now(),
    attempts        integer NOT NULL DEFAULT 0,
    last_attempt_at timestamptz,
    last_error      text
);

ALTER TABLE pending_storage_deletions OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON pending_storage_deletions TO db_app;

-- FIFO drain order for the worker.
CREATE INDEX IF NOT EXISTS idx_pending_storage_deletions_enqueued
    ON pending_storage_deletions (enqueued_at);
