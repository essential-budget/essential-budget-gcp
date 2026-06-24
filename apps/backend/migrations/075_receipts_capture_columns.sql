-- Migration 075: Receipt capture-pipeline columns (receipt plan 1, Phase 2).
--
-- Two columns discovered necessary while building the capture pipeline
-- (recorded in the plan tracker's discovered-during-implementation list):
--
-- 1. created_by_user_id: scan quota is the SCANNER's own (plan section 7.8),
--    so the receipt must record who captured it. Also the analytics key for
--    parse-quality telemetry per user. FK to users with ON DELETE SET NULL:
--    a deleted account must not delete the budget's receipts.
--
-- 2. needs_review: the exception-based review contract (plan section 7.1
--    step 5). Derived once at parse completion (low confidence, failed
--    reconciliation, insane date, duplicate fingerprint) and cleared when
--    the user saves a review; an indexed column so the Receipts-tab
--    "needs review" filter and pinned chip are server-side queries.

ALTER TABLE receipts ADD COLUMN IF NOT EXISTS created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS needs_review boolean DEFAULT false NOT NULL;

-- Quota accounting: count a user's reserved/consumed scans (parse_status
-- 'P' reserves while parsing; 'C' consumes; 'F' releases).
CREATE INDEX IF NOT EXISTS idx_receipts_quota
  ON receipts (created_by_user_id, parse_status, created_at);

CREATE INDEX IF NOT EXISTS idx_receipts_needs_review
  ON receipts (budget_id, needs_review)
  WHERE needs_review = true;
