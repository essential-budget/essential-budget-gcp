-- Migration 092: receipt close-out columns on shopping_list_items
-- (shopping-list + recipes plan, section 7.2, Phase 3).
--
-- When a scanned receipt finishes parsing, close-out auto-checks the matching
-- open items on the budget's single active list (a SUGGESTED, reversible result)
-- and records what was actually paid, so the user can see "planned vs paid".
-- These columns capture that per item:
--   - closed_out_receipt_id: the receipt that closed this item out. Doubles as
--     the idempotency key (re-parsing the same receipt never re-checks an item
--     the user has since unchecked).
--   - actual_unit_price: the matched receipt line's effective unit price, cents.
--   - planned_unit_price: the item's estimated unit price at close-out, cents
--     (NULL when it was unpriced), so the estimate-vs-actual summary is honest.
--
-- Existing rows default NULL (never closed out). Prices are otherwise NEVER
-- stored on list items (D8); these two are the deliberate exception because a
-- close-out is a point-in-time fact, not a live estimate.

ALTER TABLE shopping_list_items
  ADD COLUMN IF NOT EXISTS closed_out_receipt_id uuid,
  ADD COLUMN IF NOT EXISTS actual_unit_price integer,
  ADD COLUMN IF NOT EXISTS planned_unit_price integer;

-- Summary lookup groups a list's items by the receipt that closed them out.
CREATE INDEX IF NOT EXISTS idx_shopping_list_items_closeout
  ON shopping_list_items (list_id, closed_out_receipt_id)
  WHERE closed_out_receipt_id IS NOT NULL;
