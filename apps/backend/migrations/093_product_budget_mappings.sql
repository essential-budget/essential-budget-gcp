-- Migration 093: product -> budget Item mappings (product-budget-item-mapping +
-- tracked-posting plan, section 4.1, Step 2).
--
-- The remembered rule that powers the receipt->budget loop: each canonical
-- product maps to ONE budget Item per budget (M1, M2). A product is mapped at
-- most once; future receipts auto-apply the rule, and at close-out the actual
-- prices post as transactions toward the mapped Item's tracked event (Step 3).
--
-- Keyed by (budget_id, product_canonical, taxonomy_version) - the SAME key that
-- powers price matching everywhere else, so a future taxonomy bump never
-- silently re-points a stored mapping. `item_id` FK ON DELETE CASCADE IS the
-- "unmap on Item delete" half of M10 (the warn + reassign-first UX lives at the
-- app layer, ahead of the delete). A product may map to ANY Item (M6); whether
-- it posts actuals depends on that Item's `track_actuals` at close-out, not here.
--
-- Conventions match 089_shopping_lists_and_recipes.sql: gen_random_uuid(),
-- budget_id FK ON DELETE CASCADE, OWNER TO db_owner + GRANT to db_app,
-- idempotent DDL, shared updated_at trigger (fn_trigger_update_updated_at).

CREATE TABLE IF NOT EXISTS product_budget_mappings (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    product_canonical text NOT NULL,                 -- taxonomy key (M2)
    taxonomy_version smallint DEFAULT 1 NOT NULL,    -- which taxonomy produced the key; match within version
    item_id uuid NOT NULL REFERENCES items(id) ON DELETE CASCADE,  -- unmap on Item delete (M10)
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    source char(1) DEFAULT 'M' NOT NULL CHECK (source IN ('M', 'A')),  -- 'M' manual | 'A' ai-confirmed
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    UNIQUE (budget_id, product_canonical, taxonomy_version)  -- one rule per product per budget
);

-- The unique constraint already indexes the canonical lookup
-- (budget_id, product_canonical, taxonomy_version). Add an item_id index for the
-- reassign-all-mappings-of-this-Item path (Step 5) and the ON DELETE CASCADE.
CREATE INDEX IF NOT EXISTS idx_product_budget_mappings_item
  ON product_budget_mappings (item_id);

-- updated_at maintenance (shared trigger function from 001, as used by 074/089).
DROP TRIGGER IF EXISTS update_product_budget_mappings_updated_at ON product_budget_mappings;
CREATE TRIGGER update_product_budget_mappings_updated_at BEFORE UPDATE ON product_budget_mappings
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Ownership and runtime permissions
ALTER TABLE product_budget_mappings OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON product_budget_mappings TO db_app;
