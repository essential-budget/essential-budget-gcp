-- Migration 098: per-line composition provenance for receipt-posted transactions
-- (receipt itemized-association plan, Q-b' / slice 3d).
--
-- When a user confirms a receipt's itemized association we post one transaction
-- per mapped Item toward its open event (slice 3b/3c). Each posted transaction's
-- amount is its product lines PLUS its proportional share of the receipt's
-- non-product charges (one synthetic "Receipt taxes/fees" line, slice 1). To
-- durably answer "which specific product instances composed this event's spend"
-- AFTER the event resolves to history, we snapshot that per-line composition at
-- confirm time.
--
-- WHY A SIDE TABLE KEYED BY (budget_id, receipt_id, item_id), NOT a column on
-- transactions or an FK to it:
--   * transactions is partitioned (by in_history, then HASH budget_id), so it has
--     no single-column PK to reference with an FK.
--   * resolve/undo move a posting between in_history partitions by flipping the
--     row in place; a composition keyed to the receipt+item (NOT to the mutable
--     transaction lifecycle) is untouched by that flip, so it survives resolve AND
--     undo unchanged. The hash(receipt_id, item_id) posting rule makes
--     (budget_id, receipt_id, item_id) 1:1 with each posted transaction.
--   * re-confirming a receipt reverses then reposts (new transaction rows); the
--     stable receipt+item key lets the confirm upsert the composition in place and
--     the reversal delete exactly the reversed items' rows, with no orphan.
--
-- Lifecycle: written (upsert) on confirm; the receipt reversal
-- (reverseReceiptPostings) deletes the rows for exactly the items whose OPEN
-- postings it removes (re-confirm / detach), leaving resolved items' compositions
-- intact; a full receipt delete removes them via the receipt_id ON DELETE CASCADE.
--
-- budget_id is denormalized (and FK'd) so RLS checks never need a join, matching
-- receipt_line_items (migration 074). The composition JSONB holds the product
-- lines + the synthetic fee line; item_id/schedule_id/position/amount are columns
-- so "which event, how much" is queryable without parsing the JSON.

CREATE TABLE IF NOT EXISTS receipt_transaction_lines (
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    receipt_id uuid NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
    item_id uuid NOT NULL,             -- the mapped Item this transaction posted to
    schedule_id uuid,                  -- the event it posted toward (sch + pos)
    "position" integer,
    amount integer NOT NULL,           -- the posted transaction total, cents (product lines + fee share)
    composition jsonb NOT NULL,        -- { lines: [{lineId, nm?, prod?, amt}], fee: {label, amt}, prodSub }
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    PRIMARY KEY (budget_id, receipt_id, item_id)
);

-- The PK's leading (budget_id, receipt_id) columns already index the by-receipt
-- read and the reversal delete, so no additional index is needed.

-- updated_at maintenance (shared trigger function from migration 001).
DROP TRIGGER IF EXISTS update_receipt_transaction_lines_updated_at ON receipt_transaction_lines;
CREATE TRIGGER update_receipt_transaction_lines_updated_at BEFORE UPDATE ON receipt_transaction_lines
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Ownership and runtime permissions.
ALTER TABLE receipt_transaction_lines OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_transaction_lines TO db_app;
