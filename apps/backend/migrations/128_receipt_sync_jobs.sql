-- Migration 128: durable receipt sync job state (receipt-based budgeting v2,
-- slice S7 review fix; decisions E1/E8, pricing D7/D8).
--
-- The async sync job's running/failed state was in-process per instance
-- (slice S4), but prod runs up to 3 API instances and instances always
-- overlap during deploys: a status poll routed to a different instance fell
-- through to 'idle' while the job was still running elsewhere, tearing down
-- the client's running UI mid-job, and a re-tap could start a SECOND job for
-- the same residue (the per-instance single-flight guard does not span
-- instances), drawing AI credits twice for one build.
--
-- One row per budget (PRIMARY KEY budget_id) is the instance-independent
-- truth, exactly like the receipts table is for parse status:
--
-- - state 'R' (running) / 'F' (failed, always retryable per E1). A finished
--   job DELETES its row: 'ready' is served from the residue-hash build cache
--   (migration 127), which any instance can read.
-- - The trigger route CLAIMS the row atomically (INSERT .. ON CONFLICT DO
--   UPDATE guarded on "not currently running"), so single-flight per budget
--   holds across instances and a concurrent second trigger joins instead of
--   double-paying.
-- - job_id is the claiming job's ownership token: the job's own writes
--   (phase, completion, failure) are scoped to it, so a reclaimed row can
--   never be stomped by a zombie job from a previous claim.
-- - A 'running' row from a crashed instance is reaped on read past a
--   max-runtime horizon (the failStaleParses pattern): flipped to 'F' so the
--   client sees an honest retryable failure, never an eternal spinner.
--
-- Conventions match 127_receipt_sync_rules.sql: gen_random_uuid(), budget_id
-- FK ON DELETE CASCADE, OWNER TO db_owner + GRANT to db_app, idempotent DDL,
-- shared updated_at trigger (fn_trigger_update_updated_at).

CREATE TABLE IF NOT EXISTS receipt_sync_jobs (
    budget_id uuid NOT NULL PRIMARY KEY REFERENCES budgets(id) ON DELETE CASCADE,
    job_id uuid DEFAULT gen_random_uuid() NOT NULL,          -- ownership token of the current claim
    state char(1) DEFAULT 'R' NOT NULL CHECK (state IN ('R', 'F')),  -- running | failed
    phase text DEFAULT 'evidence' NOT NULL CHECK (phase IN ('evidence', 'model', 'finalize')),
    error text,                                              -- user-facing failure copy (state 'F')
    blocked text CHECK (blocked IS NULL OR blocked = 'credits'),  -- out-of-credits failure (D8 purchase surface)
    started_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    started_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
);

DROP TRIGGER IF EXISTS update_receipt_sync_jobs_updated_at ON receipt_sync_jobs;
CREATE TRIGGER update_receipt_sync_jobs_updated_at BEFORE UPDATE ON receipt_sync_jobs
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

ALTER TABLE receipt_sync_jobs OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_sync_jobs TO db_app;
