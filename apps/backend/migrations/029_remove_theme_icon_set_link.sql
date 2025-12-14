-- Migration: 029_remove_theme_icon_set_link.sql
-- Description: Remove icon_set_id from user_themes table
--              Themes and icon sets should be independently referenced by budgets
--              This decouples themes from icon sets for cleaner architecture

-- =====================================================
-- 1. Drop the index
-- =====================================================
DROP INDEX IF EXISTS idx_user_themes_icon_set;

-- =====================================================
-- 2. Drop the FK constraint (if exists)
-- =====================================================
ALTER TABLE user_themes DROP CONSTRAINT IF EXISTS user_themes_icon_set_id_fkey;

-- =====================================================
-- 3. Drop and recreate trigger (to remove icon_set_id dependency)
-- =====================================================
DROP TRIGGER IF EXISTS trg_theme_version ON user_themes;
DROP TRIGGER IF EXISTS trigger_theme_version ON user_themes;

CREATE OR REPLACE FUNCTION fn_trigger_theme_version()
RETURNS TRIGGER AS $$
BEGIN
  NEW.version := OLD.version + 1;
  NEW.data_updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_theme_version() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_theme_version() TO db_app;

-- =====================================================
-- 4. Drop column FIRST (before function changes)
-- =====================================================
ALTER TABLE user_themes DROP COLUMN IF EXISTS icon_set_id CASCADE;

-- =====================================================
-- 5. Recreate trigger without icon_set_id column reference
-- =====================================================
CREATE TRIGGER trigger_theme_version
BEFORE UPDATE OF theme_data, name, description ON user_themes
FOR EACH ROW
WHEN (OLD.theme_data IS DISTINCT FROM NEW.theme_data
   OR OLD.name IS DISTINCT FROM NEW.name
   OR OLD.description IS DISTINCT FROM NEW.description)
EXECUTE FUNCTION fn_trigger_theme_version();

-- =====================================================
-- 6. Update fn_get_theme_version (drop and recreate - signature change)
-- =====================================================
DROP FUNCTION IF EXISTS fn_get_theme_version(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_get_theme_version(
  p_user_id UUID,
  p_theme_id UUID
)
RETURNS TABLE (
  theme_version INTEGER,
  cache_key TEXT
) AS $$
DECLARE
  v_version INTEGER;
BEGIN
  SELECT version INTO v_version
  FROM user_themes
  WHERE id = p_theme_id
    AND (user_id = p_user_id OR is_public = TRUE);

  IF NOT FOUND THEN
    RETURN;
  END IF;

  RETURN QUERY SELECT
    v_version,
    p_theme_id || ':' || v_version;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_theme_version(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_theme_version(UUID, UUID) TO db_app;

-- =====================================================
-- 7. Update fn_copy_theme (drop and recreate - signature may differ)
-- =====================================================
DROP FUNCTION IF EXISTS fn_copy_theme(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_copy_theme(
  p_user_id UUID,
  p_theme_id UUID
) RETURNS UUID AS $$
DECLARE
  v_new_theme_id UUID;
  v_source_theme user_themes%ROWTYPE;
BEGIN
  SELECT * INTO v_source_theme
  FROM user_themes WHERE id = p_theme_id AND is_public = TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Theme not found or not public';
  END IF;

  -- Create copy (no icon_set_id - themes are independent of icon sets)
  INSERT INTO user_themes (
    user_id, name, description, theme_data,
    prompts, is_ai_generated, copied_from_id
  )
  VALUES (
    p_user_id,
    v_source_theme.name || ' (Copy)',
    v_source_theme.description,
    v_source_theme.theme_data,
    v_source_theme.prompts,
    v_source_theme.is_ai_generated,
    p_theme_id
  )
  RETURNING id INTO v_new_theme_id;

  -- Copy AI-generated backgrounds only
  INSERT INTO theme_backgrounds (theme_id, image_type, variant, image_data, description, is_uploaded)
  SELECT v_new_theme_id, image_type, variant, image_data, description, FALSE
  FROM theme_backgrounds
  WHERE theme_id = p_theme_id AND is_uploaded = FALSE;

  -- Increment copy count on source
  UPDATE user_themes SET copy_count = copy_count + 1 WHERE id = p_theme_id;

  RETURN v_new_theme_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_copy_theme(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_copy_theme(UUID, UUID) TO db_app;

-- =====================================================
-- 8. Update fn_search_public_themes (drop and recreate - signature change)
-- =====================================================
DROP FUNCTION IF EXISTS fn_search_public_themes(TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION fn_search_public_themes(
  p_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular',
  p_limit INTEGER DEFAULT 20,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  creator_id UUID,
  creator_username TEXT,
  copy_count INTEGER,
  like_count INTEGER,
  created_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    t.id,
    t.name,
    t.description,
    t.user_id as creator_id,
    u.username as creator_username,
    t.copy_count,
    t.like_count,
    t.created_at
  FROM user_themes t
  LEFT JOIN users u ON u.id = t.user_id
  WHERE t.is_public = TRUE
    AND (p_query IS NULL OR p_query = ''
         OR t.name ILIKE '%' || p_query || '%'
         OR t.description ILIKE '%' || p_query || '%')
  ORDER BY
    CASE WHEN p_sort_by = 'popular' THEN t.copy_count + t.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'copies' THEN t.copy_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN t.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'recent' THEN t.created_at END DESC NULLS LAST,
    t.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_themes(TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_themes(TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- =====================================================
-- 9. Verify column is gone
-- =====================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_themes' AND column_name = 'icon_set_id'
  ) THEN
    RAISE EXCEPTION 'Failed to drop icon_set_id column from user_themes';
  END IF;

  RAISE NOTICE 'Successfully removed icon_set_id from user_themes table';
END $$;
