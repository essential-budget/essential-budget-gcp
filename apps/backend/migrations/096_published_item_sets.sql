-- Migration 096: published_item_sets - the public publish snapshots for shopping
-- lists and recipes (shopping-list + recipes plan, sections 5, 8; D8).
--
-- Publishing freezes a list or recipe into a price-free, read-only snapshot on
-- the owner's public profile, addressable by a public slug. This is the viral
-- loop (VIRAL_STRATEGY.md) and the import interchange: anyone can read the
-- snapshot at GET /api/published/:slug (no auth) and clone/import it into their
-- own budget, where prices then resolve in THEIR context.
--
-- D8 (privacy): the snapshot carries items by canonical + name + qty + unit +
-- brand + note and NEVER personal prices or stores. That guarantee is enforced
-- in code (buildPublishSnapshot drops everything else); this table only stores
-- the already-frozen PublishedSnapshot JSON, so nothing sensitive lands here.
--
-- Model choice (plan section 8, slice plan 6.1): this is a NEW frozen-snapshot
-- table, NOT the in-place `pub` flag the theme/icon-set publishing uses, because
-- a published list/recipe must be a point-in-time copy (re-publishable in place,
-- independent of later edits to the source) and must never leak the live
-- per-viewer prices. It mirrors the theme/icon-set publish lifecycle (publish /
-- re-publish-in-place / unpublish) hung off the profiles surface.
--
-- Conventions match 074_receipts.sql / 089: gen_random_uuid(), OWNER TO
-- db_owner + GRANT to db_app, idempotent DDL, idx_{table}_{cols}.

-- ---------------------------------------------------------------------------
-- published_item_sets: one row per published list/recipe.
--   - owner_user_id: the publisher; ON DELETE CASCADE so a deleted account
--     takes its published content with it (like every other user-owned table).
--   - source_budget_id / source_list_id / source_recipe_id: provenance, all
--     SET NULL on delete so unpublishing is never forced by a source edit and a
--     snapshot survives the source being deleted (it is a frozen copy).
--   - slug: the public address; globally unique, lowercase, URL-safe. The
--     repository generates it; a UNIQUE index makes a collision a hard error
--     (the repository retries with a fresh suffix).
--   - kind: 'list' | 'recipe', mirrors PublishedSnapshot.kind.
--   - snapshot: the frozen, price-free PublishedSnapshot JSON (items +
--     recipe metadata + optional publisher-disclosed extras). The single source
--     of public truth; the public read returns exactly this.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS published_item_sets (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    owner_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_budget_id uuid REFERENCES budgets(id) ON DELETE SET NULL,
    source_list_id uuid REFERENCES shopping_lists(id) ON DELETE SET NULL,
    source_recipe_id uuid REFERENCES recipes(id) ON DELETE SET NULL,
    kind text NOT NULL CHECK (kind IN ('list', 'recipe')),
    slug text NOT NULL,
    title text NOT NULL,
    snapshot jsonb NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
);

-- The public address: globally unique.
CREATE UNIQUE INDEX IF NOT EXISTS idx_published_item_sets_slug
  ON published_item_sets (slug);

-- A creator's profile lists their published content newest-first.
CREATE INDEX IF NOT EXISTS idx_published_item_sets_owner
  ON published_item_sets (owner_user_id, created_at DESC);

-- Re-publish-in-place finds the existing snapshot for a given source quickly.
CREATE INDEX IF NOT EXISTS idx_published_item_sets_source_list
  ON published_item_sets (source_list_id) WHERE source_list_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_published_item_sets_source_recipe
  ON published_item_sets (source_recipe_id) WHERE source_recipe_id IS NOT NULL;

-- updated_at maintenance (shared trigger function from 001).
DROP TRIGGER IF EXISTS update_published_item_sets_updated_at ON published_item_sets;
CREATE TRIGGER update_published_item_sets_updated_at BEFORE UPDATE ON published_item_sets
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Ownership and runtime permissions.
ALTER TABLE published_item_sets OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON published_item_sets TO db_app;
