-- Migration 099: foreign key for shopping_list_items.closed_out_receipt_id
-- (receipt-delete UX hardening).
--
-- closed_out_receipt_id (migration 092) records the receipt that auto-closed a
-- shopping item, but it was added as a plain uuid with NO foreign key. So when
-- that receipt was deleted the column was left pointing at a row that no longer
-- exists - a dangling reference. Add the missing FK with ON DELETE SET NULL so a
-- receipt delete clears the link cleanly: the item stays checked (is_checked and
-- checked_at are untouched) and simply drops out of that receipt's planned-vs-paid
-- summary (which only reads rows where closed_out_receipt_id IS NOT NULL). The
-- close-out path only ever targets is_checked = false items, so a cleared link can
-- never cause a still-checked item to be re-closed.

-- 1) Clear any link that already dangles (points at a deleted receipt), so the
--    new constraint validates against existing data. Mirrors the FK's behaviour
--    (it clears only the pointer; the per-item price snapshots are inert once the
--    link is gone, since the summary filters on closed_out_receipt_id IS NOT NULL).
UPDATE shopping_list_items sli
SET closed_out_receipt_id = NULL
WHERE sli.closed_out_receipt_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM receipts r WHERE r.id = sli.closed_out_receipt_id
  );

-- 2) Index the referencing column so the ON DELETE SET NULL reverse lookup (find
--    items closed out by the receipt being deleted) and the close-out summary
--    self-join do not scan the table. Partial: only closed-out rows are indexed.
CREATE INDEX IF NOT EXISTS idx_shopping_list_items_closeout_receipt
  ON shopping_list_items (closed_out_receipt_id)
  WHERE closed_out_receipt_id IS NOT NULL;

-- 3) Add the FK (idempotent - ALTER TABLE ADD CONSTRAINT has no IF NOT EXISTS).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'shopping_list_items_closed_out_receipt_id_fkey'
      AND conrelid = 'shopping_list_items'::regclass
  ) THEN
    ALTER TABLE shopping_list_items
      ADD CONSTRAINT shopping_list_items_closed_out_receipt_id_fkey
      FOREIGN KEY (closed_out_receipt_id) REFERENCES receipts(id)
      ON DELETE SET NULL;
  END IF;
END $$;
