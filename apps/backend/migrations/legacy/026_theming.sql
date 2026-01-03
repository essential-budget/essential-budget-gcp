-- Migration: Theming System Updates
-- Consolidated from migrations 026-032
-- - Adds palette-based color system to history (palette_index, category_parent_id)
-- - Removes static foreground_color from categories, accounts, and history
-- - Removes theme_backgrounds feature
-- - Adds style_preset to user_themes
-- - Updates views and functions for palette-based colors

-- ============================================
-- 1. Add palette color fields to history table
-- ============================================

-- palette_index: Index into theme's palette array (for expense/transfer categories)
ALTER TABLE history ADD COLUMN IF NOT EXISTS palette_index SMALLINT;

-- category_parent_id: Parent category ID at time of resolution (to detect subcategories)
-- Used to derive is_subcategory (category_parent_id IS NOT NULL)
ALTER TABLE history ADD COLUMN IF NOT EXISTS category_parent_id UUID;

-- ============================================
-- 2. Drop v_history view FIRST (before dropping columns it depends on)
-- ============================================

DROP VIEW IF EXISTS v_history;

-- ============================================
-- 3. Drop redundant columns from history
-- ============================================

-- is_income is redundant with category_type = 'I'
ALTER TABLE history DROP COLUMN IF EXISTS is_income;

-- is_subcategory replaced by category_parent_id IS NOT NULL
ALTER TABLE history DROP COLUMN IF EXISTS is_subcategory;

-- foreground_color and background_color now derived from theme palette
ALTER TABLE history DROP COLUMN IF EXISTS foreground_color;
ALTER TABLE history DROP COLUMN IF EXISTS background_color;

-- ============================================
-- 4. Drop and recreate v_categories WITHOUT foreground_color
-- ============================================

DROP VIEW IF EXISTS v_categories;

CREATE VIEW v_categories AS
SELECT
  c.id AS id,
  c.budget_id AS bgt,
  c.type AS typ,
  c.name AS nm,
  c.description AS des,
  c.icon_name AS icn,
  -- foreground_color removed - now derived from theme palette
  c.sort_order AS sort,
  c.parent_id AS par
FROM categories c;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    EXECUTE 'ALTER VIEW v_categories OWNER TO db_owner';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    EXECUTE 'GRANT SELECT ON v_categories TO db_app';
  END IF;
END $$;

-- ============================================
-- 5. Drop and recreate v_accounts WITHOUT foreground_color
-- ============================================

DROP VIEW IF EXISTS v_accounts;

CREATE VIEW v_accounts AS
SELECT
  a.id AS id,
  a.budget_id AS bgt,
  a.name AS nm,
  a.description AS des,
  a.balance AS bal,
  -- foreground_color removed - now derived from theme palette
  a.icon_name AS icn,
  a.sort_order AS sort
FROM accounts a;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    EXECUTE 'ALTER VIEW v_accounts OWNER TO db_owner';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    EXECUTE 'GRANT SELECT ON v_accounts TO db_app';
  END IF;
END $$;

-- ============================================
-- 6. Drop foreground_color from categories and accounts tables
-- ============================================

ALTER TABLE categories DROP COLUMN IF EXISTS foreground_color;
ALTER TABLE accounts DROP COLUMN IF EXISTS foreground_color;

-- ============================================
-- 7. Recreate v_history with palette-based fields (dropped in section 2)
-- ============================================

CREATE VIEW v_history AS
SELECT
  h.id AS id,
  h.status AS sts,
  h.created_at AS dt,

  -- Item info
  h.budget_id AS "bgtId",
  h.item_id AS "itmId",
  h.position AS pos,
  h.due_date AS due,

  -- Item/change data
  h.name AS nm,
  h.description AS des,
  h.amount AS amt,
  h.paid_date AS pd,
  h.budgeted_amount AS "bgtAmt",

  -- Account info
  h.account_id AS "actId",
  h.account_name AS "actNm",

  -- Category info
  h.category_id AS "catId",
  h.category_type AS "catTyp",
  h.category_name AS "catNm",
  h.category_parent_id AS "catPar",

  -- Category styling - palette-based only
  h.palette_index AS "palIdx",
  h.icon_name AS icn,

  -- Hashes for undo validation
  h.item_hash AS "itmHash",
  h.account_hash AS "actHash",
  h.category_hash AS "catHash",
  h.transaction_hash AS "txHsh"

FROM history h;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    EXECUTE 'ALTER VIEW v_history OWNER TO db_owner';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    EXECUTE 'GRANT SELECT ON v_history TO db_app';
  END IF;
END $$;

-- ============================================
-- 8. Remove theme_backgrounds feature
-- ============================================

-- Drop trigger first
DROP TRIGGER IF EXISTS trg_theme_background_version ON theme_backgrounds;

-- Drop function
DROP FUNCTION IF EXISTS fn_trigger_theme_background_version();

-- Drop index
DROP INDEX IF EXISTS idx_theme_backgrounds_theme;

-- Drop table
DROP TABLE IF EXISTS theme_backgrounds;

-- ============================================
-- 9. Recreate fn_copy_theme without backgrounds copy logic
-- ============================================

DROP FUNCTION IF EXISTS fn_copy_theme(UUID, UUID);

CREATE FUNCTION fn_copy_theme(
  p_source_theme_id UUID,
  p_target_user_id UUID
)
RETURNS UUID AS $$
DECLARE
  v_new_theme_id UUID;
  v_source_user_id UUID;
BEGIN
  -- Get source user for attribution
  SELECT user_id INTO v_source_user_id
  FROM user_themes
  WHERE id = p_source_theme_id;

  -- Create new theme as a copy
  INSERT INTO user_themes (
    user_id, name, description, icon_set_id,
    theme_data, prompts, is_ai_generated,
    is_public, copied_from_id, copied_from_user_id, version
  )
  SELECT
    p_target_user_id,
    name || ' (Copy)',
    description,
    icon_set_id,
    theme_data,
    prompts,
    is_ai_generated,
    false, -- Copies are not public by default
    p_source_theme_id,
    v_source_user_id,
    1
  FROM user_themes
  WHERE id = p_source_theme_id
  RETURNING id INTO v_new_theme_id;

  -- Increment copy count on source theme
  UPDATE user_themes
  SET copy_count = copy_count + 1
  WHERE id = p_source_theme_id;

  RETURN v_new_theme_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_copy_theme(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_copy_theme(UUID, UUID) TO db_app;

-- ============================================
-- 10. Update fn_search_history with palette fields (no foreground_color)
-- ============================================

DROP FUNCTION IF EXISTS fn_search_history(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION fn_search_history(
  p_user_id UUID,
  p_budget_id UUID,
  p_search_text TEXT,
  p_timezone TEXT DEFAULT 'UTC',
  p_status TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  status CHAR(1),
  created_at TIMESTAMPTZ,
  due_date DATE,
  name TEXT,
  description TEXT,
  amount INTEGER,
  budgeted_amount INTEGER,
  paid_date DATE,
  budget_id UUID,
  item_id UUID,
  "position" INTEGER,
  account_id UUID,
  account_name TEXT,
  category_id UUID,
  category_type CHAR(1),
  category_name TEXT,
  icon_name TEXT,
  -- Palette color fields for themed icons
  palette_index SMALLINT,
  is_income BOOLEAN,
  is_subcategory BOOLEAN,
  -- Hash fields
  item_hash TEXT,
  account_hash TEXT,
  category_hash TEXT,
  transaction_hash TEXT,
  change_id UUID,
  -- Change data fields
  chg_id UUID,
  chg_budget_id UUID,
  chg_item_id UUID,
  chg_position INTEGER,
  chg_name TEXT,
  chg_description TEXT,
  chg_amount INTEGER,
  chg_pay_on_date DATE,
  chg_paid_date DATE,
  chg_sort_order NUMERIC(15, 8)
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  normalized_query TEXT;
BEGIN
  -- Normalize search text: remove leading zeros, symbols, format as websearch
  normalized_query := regexp_replace(p_search_text, '^\$', '', 'g');  -- Remove dollar signs
  normalized_query := regexp_replace(normalized_query, '^0+', '', 'g');  -- Remove leading zeros

  RETURN QUERY
  SELECT
    h.id,
    h.status,
    h.created_at,
    h.due_date,
    h.name,
    h.description,
    h.amount,
    h.budgeted_amount,
    h.paid_date,
    h.budget_id,
    h.item_id,
    h.position,
    h.account_id,
    h.account_name,
    h.category_id,
    h.category_type,
    h.category_name,
    h.icon_name,
    -- Palette color fields (derived from category_type and category_parent_id)
    h.palette_index,
    (h.category_type = 'I') AS is_income,
    (h.category_parent_id IS NOT NULL) AS is_subcategory,
    -- Hash fields
    h.item_hash,
    h.account_hash,
    h.category_hash,
    h.transaction_hash,
    h.change_id,
    -- Change data (LEFT JOIN)
    c.id AS chg_id,
    c.budget_id AS chg_budget_id,
    c.item_id AS chg_item_id,
    c.position AS chg_position,
    c.name AS chg_name,
    c.description AS chg_description,
    c.amount AS chg_amount,
    c.pay_on_date AS chg_pay_on_date,
    c.paid_date AS chg_paid_date,
    c.sort_order AS chg_sort_order
  FROM history h
  LEFT JOIN item_event_changes c ON h.change_id = c.id
  WHERE h.budget_id = p_budget_id
    AND (p_status IS NULL OR h.status = p_status)
    AND (
      -- Full-text search on search_text column
      h.search_text_vector @@ websearch_to_tsquery('english', normalized_query)
      OR
      -- Fallback: ILIKE for partial matches (handles decimal amounts like "125.00")
      h.search_text ILIKE '%' || p_search_text || '%'
    )
  ORDER BY
    -- Rank by relevance first
    ts_rank(h.search_text_vector, websearch_to_tsquery('english', normalized_query)) DESC,
    -- Then by date
    h.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;

-- Set ownership and permissions
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    EXECUTE 'ALTER FUNCTION fn_search_history(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION fn_search_history(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER) TO db_app';
  END IF;
END $$;

-- ============================================
-- 11. Add style_preset to user_themes
-- ============================================

ALTER TABLE user_themes ADD COLUMN IF NOT EXISTS style_preset TEXT;

COMMENT ON COLUMN user_themes.style_preset IS 'Style preset used for AI theme generation (e.g., tropical, modern, christmas)';

-- ============================================
-- 12. Backfill palette_index values in history
-- ============================================

-- Update palette_index for each history record based on its category's position
-- among top-level E/T categories (sorted by sort_order)
WITH category_palette AS (
  -- Get the palette index for each category
  -- For subcategories, use the parent's palette index
  SELECT
    c.id AS category_id,
    c.budget_id,
    CASE
      WHEN c.type = 'I' THEN NULL  -- Income uses theme's inc color, not palette
      ELSE (
        -- Find the position of this category's top-level parent among E/T categories
        SELECT COUNT(*)::SMALLINT - 1
        FROM categories parent
        WHERE parent.budget_id = c.budget_id
          AND parent.parent_id IS NULL
          AND parent.type IN ('E', 'T')
          AND parent.sort_order <= COALESCE(
            -- If this is a subcategory, find the top-level parent's sort_order
            (SELECT p.sort_order FROM categories p WHERE p.id = c.parent_id),
            -- Otherwise use this category's sort_order
            c.sort_order
          )
      )
    END AS palette_index
  FROM categories c
)
UPDATE history h
SET palette_index = cp.palette_index
FROM category_palette cp
WHERE h.category_id = cp.category_id
  AND h.budget_id = cp.budget_id
  AND h.category_type IN ('E', 'T');

-- Set palette_index to NULL for income records (they use theme's inc color)
UPDATE history
SET palette_index = NULL
WHERE category_type = 'I';
