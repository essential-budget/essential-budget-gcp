-- Migration 119: Recipe photos.
--
-- Recipe photos plan (docs/plans/2026-07-27-recipe-photos-slice-plan.md)
-- slice P.1. A Premium user attaches up to ten photos to a recipe; each is
-- screened by Vision SafeSearch and a Gemini vision call BEFORE anything is
-- stored, so a row here always represents an image that passed moderation.
--
-- Conventions match 089_shopping_lists_and_recipes.sql: gen_random_uuid(),
-- budget_id denormalized onto the child table so RLS checks never need a join,
-- ON DELETE CASCADE from both recipes and budgets, OWNER TO db_owner + GRANT to
-- db_app, idempotent DDL.
--
-- NO STORAGE PATH COLUMN, deliberately. Object paths are derived at read time
-- from (budget_id, recipe_id, id), exactly as receipts derive theirs, so a
-- restored, edited or crafted row can never address a foreign object. A stored
-- path would be a capability; a derived one is not.
--
-- The plan named this migration 111, written before 111-118 landed. Renumbered
-- to 119 on 2026-08-01.

-- ---------------------------------------------------------------------------
-- recipe_images: one row per stored photo. `moderated_at` is the record that
-- the screening actually ran, and is NOT NULL because a row may not exist
-- without it: moderation gates the row, and publishing later reads rows.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS recipe_images (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,  -- denormalized for RLS without a join
    sort_order integer DEFAULT 0 NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    sha256 text NOT NULL,                    -- content hash of the stored JPEG
    width integer NOT NULL,
    height integer NOT NULL,
    bytes integer NOT NULL,
    moderated_at timestamptz DEFAULT now() NOT NULL,
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
);

-- Listing a recipe's gallery in display order.
CREATE INDEX IF NOT EXISTS idx_recipe_images_recipe
  ON recipe_images (recipe_id, sort_order);

-- ONE primary per recipe, guaranteed by the database rather than by
-- application code. Note this cannot be DEFERRABLE (partial indexes never
-- are), which is why setPrimary is two statements under a row lock rather than
-- a single `SET is_primary = (id = $1)`: that form can raise a transient
-- violation mid-statement, and whether it does is row-order dependent, so it
-- would pass locally and flake in production.
CREATE UNIQUE INDEX IF NOT EXISTS idx_recipe_images_one_primary
  ON recipe_images (recipe_id) WHERE is_primary;

DROP TRIGGER IF EXISTS update_recipe_images_updated_at ON recipe_images;
CREATE TRIGGER update_recipe_images_updated_at BEFORE UPDATE ON recipe_images
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Ownership and runtime permissions
ALTER TABLE recipe_images OWNER TO db_owner;

GRANT SELECT, INSERT, UPDATE, DELETE ON recipe_images TO db_app;
