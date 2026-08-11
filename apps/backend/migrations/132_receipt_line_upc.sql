-- Migration 132: capture the product code printed on a receipt line
-- (receipt scan accuracy plan, S1 / decision D1).
--
-- WHY: the parse prompt used to instruct the model to DROP the UPC/PLU digits
-- printed on a grocery line, and the line contract had nowhere to put them. The
-- model was then asked to identify a product from a 10-character abbreviation
-- ("SBR 8OZ PN") while the exact product code sat next to it on the same line
-- (040822346130). Guessing from the letters produced "Sweet Baby Ray's Barbecue
-- Sauce" for Sabra hummus. The code is the identity; the abbreviation is a hint.
--
-- What the column holds:
--   * a loose-produce PLU: 4 digits inside the IFPS 3000-4999 band, or its
--     5-digit form (an 8 or 9 prefix in front of that same band),
--   * a retail GTIN as printed: UPC-A (12), EAN-13 (13), GTIN-14 (14),
--   * NULL when the line prints no code, which is normal and common
--     (restaurants, PDF invoices, weighed produce sold without a PLU).
-- Digits are stored EXACTLY as printed: no checksum repair, no zero padding
-- (D1). The shape is enforced in code, by ONE shared contract
-- (packages/shared/src/utils/receiptProductCode.ts) applied on every write
-- path: the parse layer, the line-items editor save, backup restore, and the
-- repository INSERT that is the single place this column is written. A value
-- that is not a printed product code is rejected at the API boundary and
-- stored as NULL, never as a plausible-looking code. Plain text rather than a
-- CHECK constraint so the accepted set stays testable and can follow the
-- parser without a migration; the write seam is what makes it true.
--
-- No index: nothing looks a line up BY code yet. The per-budget name memory
-- (S7) is its own table keyed on the code and brings its own index; adding an
-- unused index here would be dead weight on every line-item write.

ALTER TABLE receipt_line_items
  ADD COLUMN IF NOT EXISTS upc text;

COMMENT ON COLUMN receipt_line_items.upc IS
  'Product code printed on the line (UPC/EAN/GTIN/PLU), digits exactly as printed; NULL when the line prints none.';

-- Ownership + runtime grants are table-level and already cover a new column;
-- re-asserted here (idempotent) so this migration is self-describing.
ALTER TABLE receipt_line_items OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_line_items TO db_app;
