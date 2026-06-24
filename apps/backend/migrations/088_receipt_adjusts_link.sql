-- Migration 088: Refund / credit association for deduction accuracy (Plan 5).
--
-- A receipt with adjusts_receipt_id set is a refund / credit / price
-- adjustment that reduces the deductible base of the receipt it points at
-- (decision R1). The year-end tax report nets a refund's deductible lines
-- against the linked original WITHIN the same tax year only (R4) and floors
-- the net at 0; refunds in a later year surface as prior-year adjustments.
--
-- Self-referencing FK on receipts; ON DELETE SET NULL so deleting the original
-- leaves the refund unlinked (it then resurfaces as a possible unlinked refund,
-- section 6) rather than cascading the refund away. Partial index for the
-- per-original refund lookup. CHECK forbids a receipt adjusting itself; the
-- link route additionally enforces same budget + currency and rejects a direct
-- cycle.
--
-- ADD COLUMN on an existing table inherits ownership and grants, so no
-- OWNER TO / GRANT is needed (see migration 075/087).

ALTER TABLE receipts
  ADD COLUMN IF NOT EXISTS adjusts_receipt_id uuid
  REFERENCES receipts(id) ON DELETE SET NULL;

ALTER TABLE receipts DROP CONSTRAINT IF EXISTS receipts_adjusts_not_self_check;
ALTER TABLE receipts
  ADD CONSTRAINT receipts_adjusts_not_self_check
  CHECK (adjusts_receipt_id IS NULL OR adjusts_receipt_id <> id);

CREATE INDEX IF NOT EXISTS idx_receipts_adjusts
  ON receipts(adjusts_receipt_id)
  WHERE adjusts_receipt_id IS NOT NULL;
