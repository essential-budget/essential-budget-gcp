-- Migration 089: Shopping lists + recipes - core tables (the shared item-set
-- backbone).
--
-- Shopping-list + recipes plan (docs/plans/2026-06-20-shopping-list-plan.md)
-- sections 5, 6. Four budget-scoped, extension-only tables. A shopping list is
-- an item set you check off; a recipe is an item set plus title/instructions/
-- servings. Both item tables carry `product_canonical` + `taxonomy_version`
-- mirroring `receipt_line_items` (migration 074) so price matching stays
-- version-consistent across receipts, lists, and recipes (plan section 5.1).
--
-- Conventions match 074_receipts.sql: gen_random_uuid(), budget_id FKs with
-- ON DELETE CASCADE (the budget-delete path relies on cascade like every other
-- budget-scoped table), budget_id denormalized onto child item tables so RLS
-- checks never need a join, OWNER TO db_owner + GRANT to db_app, idempotent
-- DDL. Prices are computed at READ time (plan section 6.1) and never stored,
-- except an explicit user-entered `manual_unit_price` fallback.

-- ---------------------------------------------------------------------------
-- 1. shopping_lists: multiple per budget; sharing is inherited from the budget
--    (plan D1). `category_id` is the optional budget-comparison mapping
--    (plan section 7.2); SET NULL so deleting a category never breaks a list.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shopping_lists (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    name text NOT NULL,
    category_id uuid REFERENCES categories(id) ON DELETE SET NULL,  -- optional budget comparison
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    archived boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL
);

-- ---------------------------------------------------------------------------
-- 2. shopping_list_items: one row per list line. budget_id denormalized for
--    RLS without a join (mirrors receipt_line_items). `taxonomy_version`
--    pins which canonical taxonomy produced product_canonical so a future
--    taxonomy bump never silently mis-prices stored items (plan section 5.1).
--    check/assign state is what makes a list item more than a recipe ingredient.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shopping_list_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    list_id uuid NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,  -- denormalized for RLS without a join
    product_canonical text,                 -- D9 taxonomy key; null until matched
    taxonomy_version smallint DEFAULT 1 NOT NULL,  -- which taxonomy produced product_canonical
    name text NOT NULL,                     -- display name
    raw_input text,                         -- exactly as the user typed it
    brand text,                             -- substitution signal
    quantity numeric(10,3) DEFAULT 1,       -- in PURCHASE terms (plan section 7.1)
    unit text,                              -- 'gal', 'lb', 'ea', null when unknown
    category_hint text,                     -- aisle grouping hint, advisory only
    note text,
    is_checked boolean DEFAULT false NOT NULL,
    checked_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    checked_at timestamptz,
    added_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    assigned_to_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    manual_unit_price integer,              -- cents; user-entered price fallback (plan 7.1 step 4)
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL
);

-- ---------------------------------------------------------------------------
-- 3. recipes: an item set plus title/instructions/servings. `source_url` and
--    `source_published_id` carry provenance (plan section 6.2, 8.5). Recipe
--    search uses the generated `search_vector` (plus an ingredient-name join),
--    mirroring receipt_line_items.search_vector and history.search_vector.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recipes (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    title text NOT NULL,
    instructions text,
    servings integer,
    prep_minutes integer,
    cook_minutes integer,
    source_published_id uuid,               -- set when imported from a published recipe (provenance)
    source_url text,                        -- set when imported from a URL (attribution; plan 8.5 legal guardrail)
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    archived boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    search_vector tsvector GENERATED ALWAYS AS
      (to_tsvector('english'::regconfig,
        coalesce(title, '') || ' ' || coalesce(instructions, ''))) STORED,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL
);

-- ---------------------------------------------------------------------------
-- 4. recipe_ingredients: mirrors shopping_list_items minus check/assign state.
--    budget_id denormalized for RLS without a join. quantity is in COOKING
--    terms (plan section 7.1), so recipe pricing needs the same-dimension unit
--    conversion utility and is framed as an estimate (plan D13).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recipe_ingredients (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,  -- denormalized for RLS without a join
    product_canonical text,
    taxonomy_version smallint DEFAULT 1 NOT NULL,  -- match within version (plan section 5.1)
    name text NOT NULL,
    raw_input text,
    brand text,
    quantity numeric(10,3) DEFAULT 1,       -- in COOKING terms
    unit text,
    category_hint text,
    note text,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL
);

-- Indexes (plan section 6)
CREATE INDEX IF NOT EXISTS idx_shopping_lists_budget
  ON shopping_lists (budget_id, archived, sort_order);        -- active-list listing
CREATE INDEX IF NOT EXISTS idx_shopping_list_items_list
  ON shopping_list_items (list_id);
CREATE INDEX IF NOT EXISTS idx_shopping_list_items_product
  ON shopping_list_items (budget_id, product_canonical);      -- matching + receipt close-out
CREATE INDEX IF NOT EXISTS idx_recipes_budget
  ON recipes (budget_id, archived, sort_order);
CREATE INDEX IF NOT EXISTS idx_recipes_search
  ON recipes USING GIN (search_vector);                       -- recipe search
CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_recipe
  ON recipe_ingredients (recipe_id);
CREATE INDEX IF NOT EXISTS idx_recipe_ingredients_product
  ON recipe_ingredients (budget_id, product_canonical);

-- updated_at maintenance (shared trigger function from 001, as used by 074).
-- recipe_ingredients has no updated_at (immutable except via full replace), so
-- it gets no trigger.
DROP TRIGGER IF EXISTS update_shopping_lists_updated_at ON shopping_lists;
CREATE TRIGGER update_shopping_lists_updated_at BEFORE UPDATE ON shopping_lists
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
DROP TRIGGER IF EXISTS update_shopping_list_items_updated_at ON shopping_list_items;
CREATE TRIGGER update_shopping_list_items_updated_at BEFORE UPDATE ON shopping_list_items
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
DROP TRIGGER IF EXISTS update_recipes_updated_at ON recipes;
CREATE TRIGGER update_recipes_updated_at BEFORE UPDATE ON recipes
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Ownership and runtime permissions
ALTER TABLE shopping_lists OWNER TO db_owner;
ALTER TABLE shopping_list_items OWNER TO db_owner;
ALTER TABLE recipes OWNER TO db_owner;
ALTER TABLE recipe_ingredients OWNER TO db_owner;

GRANT SELECT, INSERT, UPDATE, DELETE ON shopping_lists TO db_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON shopping_list_items TO db_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON recipes TO db_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON recipe_ingredients TO db_app;
