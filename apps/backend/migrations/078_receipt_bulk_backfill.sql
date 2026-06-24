-- 078: Receipt bulk backfill (Plan 3, phases B-1/B-2).
--
-- upload_batch_id groups the receipts of one multi-file backfill upload so
-- the batch layer can suppress per-entity SSE for them (excessive tier:
-- throttled receipt-batch progress + one terminal complete instead of
-- hundreds of entity events), aggregate parse progress, and drive the
-- triage screen. NULL for ordinary single/small captures.
--
-- duplicate_of_receipt_id records the suspected original when dedup layer 2
-- (perceptual hash, pre-parse) or layer 3 (post-parse fingerprint) flags a
-- receipt, so triage can show the pair side by side. ON DELETE SET NULL:
-- losing the original must never block or cascade into the duplicate.
--
-- New parse_status 'H' (held): a batch-uploaded image that perceptually
-- matches an existing receipt is persisted but NOT parsed. No AI spend and
-- no quota consumption (quota counts P + C only; 'H' behaves like a
-- pre-reservation that was never made). Triage "Keep" flips H -> P and
-- enqueues the parse (the ledger sync trigger then reserves quota);
-- "Discard" deletes the row. Held rows are NOT stuck-parse-reaper
-- candidates: they wait on a user decision, not on a worker.

ALTER TABLE receipts ADD COLUMN IF NOT EXISTS upload_batch_id uuid;
ALTER TABLE receipts ADD COLUMN IF NOT EXISTS duplicate_of_receipt_id uuid
    REFERENCES receipts(id) ON DELETE SET NULL;

-- Triage + batch progress counting path
CREATE INDEX IF NOT EXISTS idx_receipts_batch
    ON receipts (budget_id, upload_batch_id)
    WHERE upload_batch_id IS NOT NULL;

-- Admit 'H' to the receipts state machine and its ledger mirror
ALTER TABLE receipts DROP CONSTRAINT IF EXISTS receipts_parse_status_check;
ALTER TABLE receipts ADD CONSTRAINT receipts_parse_status_check
    CHECK (parse_status IN ('P', 'C', 'F', 'H'));

ALTER TABLE receipt_scan_usage DROP CONSTRAINT IF EXISTS receipt_scan_usage_status_check;
ALTER TABLE receipt_scan_usage ADD CONSTRAINT receipt_scan_usage_status_check
    CHECK (status IN ('P', 'C', 'F', 'H'));
