-- Migration 095: drop shopping_lists.category_id (product-budget-item-mapping +
-- tracked-posting plan, Step 4).
--
-- The Phase-3 budget-comparison-by-CATEGORY model is retired. A shopping list no
-- longer maps to a single budget Category; budget context now comes from the
-- per-Item forecast (each product maps to a budget Item, M1/M7), which reads the
-- product_budget_mappings rule, not this column. The column and its
-- ON DELETE SET NULL FK to categories are no longer referenced by any repository
-- or route, so we remove them.
--
-- DROP COLUMN also drops the column's FK constraint to categories automatically;
-- the only index on shopping_lists (idx_shopping_lists_budget over
-- budget_id, archived, sort_order) does not reference category_id, so nothing
-- else needs cleanup. Idempotent via IF EXISTS.

ALTER TABLE shopping_lists DROP COLUMN IF EXISTS category_id;
