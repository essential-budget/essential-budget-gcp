-- Migration 086: Incremental community-price contribution (receipt Plan 2.5).
--
-- Replaces the contribution job's full-pool rebuild with an incremental,
-- change-driven model. Two additions:
--
--   1. shared_price_facts.receipt_key: a one-way HMAC of the receipt id (same
--      per-deployment secret as contributor_key, app layer only). It lets the
--      contribution job upsert/delete a single receipt's facts (delete-by-
--      receipt-key, then re-insert that receipt's eligible lines) instead of
--      rebuilding the whole pool. It is internal-only (the facts table is read
--      solely by the rollup job) and groups facts by receipt, which is weaker
--      linkage than the contributor_key already on each row, so it adds no new
--      exposed surface or re-identification path.
--
--   2. shared_price_contribution_queue: a transactional outbox. Triggers on
--      `receipts` enqueue a receipt_id when its contribution eligibility could
--      have changed (parse complete / correction / duplicate-mark / etc., gated
--      on the scanner currently sharing) or when it is deleted. The
--      contribution job drains the queue, so its work scales with CHANGED
--      receipts, not the whole pool. The per-receipt PK collapses repeated
--      changes to one pending row.
--
-- All eligibility transitions surface as `receipts` column writes (line items
-- are inserted during parse, then parse_status flips to 'C'), so the triggers
-- live on `receipts` only: no per-line trigger on the hot capture path.

-- 1. receipt_key on the facts table -------------------------------------------
ALTER TABLE shared_price_facts ADD COLUMN IF NOT EXISTS receipt_key text;

-- Per-receipt delete/upsert key for the contribution job.
CREATE INDEX IF NOT EXISTS idx_shared_price_facts_receipt
    ON shared_price_facts (receipt_key);

-- 2. contribution outbox queue ------------------------------------------------
CREATE TABLE IF NOT EXISTS shared_price_contribution_queue (
    receipt_id  uuid PRIMARY KEY,        -- collapses repeated changes to one row
    op          char(1) NOT NULL,        -- 'U' upsert/re-evaluate | 'D' delete
    enqueued_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT shared_price_contribution_queue_op_check CHECK (op IN ('U', 'D'))
);

ALTER TABLE shared_price_contribution_queue OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON shared_price_contribution_queue TO db_app;

-- FIFO drain order for the job.
CREATE INDEX IF NOT EXISTS idx_shared_price_contribution_queue_enqueued
    ON shared_price_contribution_queue (enqueued_at);

-- 3. enqueue triggers on receipts ---------------------------------------------
-- Upsert path: enqueue 'U' when a contribution-relevant column changes on a
-- completed receipt whose scanner is currently sharing. The job re-checks full
-- eligibility, so this enqueues broadly on relevant changes; the sharing gate
-- keeps the users who never opt in from generating any queue writes. The WHEN
-- clause restricts firing to completed, attributed receipts (a subquery cannot
-- live in a trigger WHEN, so the sharing check stays in the function body).
CREATE OR REPLACE FUNCTION fn_enqueue_receipt_contribution() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM receipt_share_settings s
    WHERE s.user_id = NEW.created_by_user_id AND s.enabled
  ) THEN
    INSERT INTO shared_price_contribution_queue (receipt_id, op, enqueued_at)
    VALUES (NEW.id, 'U', now())
    ON CONFLICT (receipt_id) DO UPDATE
      SET op = 'U', enqueued_at = now();
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION fn_enqueue_receipt_contribution() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_enqueue_receipt_contribution() TO db_app;

-- Delete path: enqueue 'D' for any receipt being removed (one row per receipt
-- deletion; ungated because delete-by-receipt-key is a no-op when no facts
-- exist). BEFORE DELETE captures the receipt_id while the row still exists, so
-- a cascade-deleted receipt's facts are still cleaned without the row.
CREATE OR REPLACE FUNCTION fn_enqueue_receipt_contribution_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  INSERT INTO shared_price_contribution_queue (receipt_id, op, enqueued_at)
  VALUES (OLD.id, 'D', now())
  ON CONFLICT (receipt_id) DO UPDATE
    SET op = 'D', enqueued_at = now();
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_enqueue_receipt_contribution_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_enqueue_receipt_contribution_delete() TO db_app;

DROP TRIGGER IF EXISTS trg_receipts_enqueue_contribution ON receipts;
CREATE TRIGGER trg_receipts_enqueue_contribution
  AFTER INSERT OR UPDATE OF
    parse_status, needs_review, user_corrected, receipt_date,
    store_country, duplicate_of_receipt_id, created_by_user_id
  ON receipts
  FOR EACH ROW
  WHEN (NEW.parse_status = 'C' AND NEW.created_by_user_id IS NOT NULL)
  EXECUTE FUNCTION fn_enqueue_receipt_contribution();

DROP TRIGGER IF EXISTS trg_receipts_enqueue_contribution_delete ON receipts;
CREATE TRIGGER trg_receipts_enqueue_contribution_delete
  BEFORE DELETE ON receipts
  FOR EACH ROW
  EXECUTE FUNCTION fn_enqueue_receipt_contribution_delete();
