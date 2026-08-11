-- Migration 133: remember what a user called a product, per budget
-- (receipt scan accuracy plan, S7a / decisions D2 and D3).
--
-- WHY: the parser identifies a grocery line from an abbreviation and an exact
-- product code. When it gets the name wrong ("SBR 8OZ PN", code 040822346130,
-- named "Sweet Baby Ray's Barbecue Sauce" for Sabra hummus) the user fixes it
-- in the line-items editor - and then the NEXT receipt for the same product
-- comes back wrong again. This table is the memory of that correction, keyed on
-- the printed code because that is the only stable identity a receipt carries.
--
-- THE BOUNDARY THIS TABLE ENFORCES (D2): a correction is one budget's judgment
-- and never becomes another budget's data. The key is (budget_id, upc), and
-- every read and write is scoped through budget_access, so nothing here can
-- travel between budgets or into the shared community price dataset. That is
-- the same boundary the contribution job already keeps: a user_corrected
-- receipt is excluded from the shared dataset entirely.
--
-- WHAT IT DELIBERATELY CANNOT HOLD (D3): a display NAME and nothing else. There
-- is no column for product_canonical, quantity or unit, because those three are
-- what the community rollups aggregate on, and a private correction that could
-- set them would let one user's judgment re-enter shared data through the next
-- scan - which would still carry user_corrected = false. Enforcing that in the
-- SCHEMA rather than in the callers is the point: a future writer cannot pass
-- a canonical product through a column that does not exist.
--
-- `upc` matches the receipt_line_items column added in migration 132: digits
-- exactly as printed, no checksum repair and no padding, and only a value that
-- satisfies the one shared contract (packages/shared/src/utils/
-- receiptProductCode.ts) is ever written. A junk key would remember a name for
-- the wrong product, which is worse than remembering nothing.

CREATE TABLE IF NOT EXISTS receipt_product_names (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    upc text NOT NULL,                 -- printed product code, digits as printed (132)
    name text NOT NULL,                -- the display name this budget uses for it
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT receipt_product_names_unique UNIQUE (budget_id, upc)
);

COMMENT ON TABLE receipt_product_names IS
  'Per-budget display name for a printed product code, recorded from a user''s line-item name edit. Name only: never product_canonical, quantity or unit (D3), and never shared between budgets (D2).';

-- The unique constraint is also the lookup index: every read is
-- (budget_id, upc) or (budget_id, upc IN (...)) for one receipt's codes.

DROP TRIGGER IF EXISTS update_receipt_product_names_updated_at
  ON receipt_product_names;
CREATE TRIGGER update_receipt_product_names_updated_at
  BEFORE UPDATE ON receipt_product_names
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

ALTER TABLE receipt_product_names OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_product_names TO db_app;
