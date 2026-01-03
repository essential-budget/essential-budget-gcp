-- Migration: 042_remove_copy_and_template_features.sql
-- Description: Remove unused copy and template functionality from themes and icon sets
--              - Drop copied_from_id column (copy feature removed)
--              - Drop is_template column (templates will be published to community instead)
--              - Drop copy_count column (no longer tracking copies)
--              - Drop parent_set_id column (was used for copy feature)
--              - Drop fn_copy_theme function
--              - Keep unreferenced_at (used by cron job for cleanup)

-- =====================================================
-- 1. Drop copy-related functions
-- =====================================================
DROP FUNCTION IF EXISTS fn_copy_theme(UUID, UUID);

-- =====================================================
-- 2. Drop columns from user_themes
-- =====================================================
ALTER TABLE user_themes DROP COLUMN IF EXISTS copied_from_id;
ALTER TABLE user_themes DROP COLUMN IF EXISTS is_template;
ALTER TABLE user_themes DROP COLUMN IF EXISTS copy_count;

-- =====================================================
-- 3. Drop copy_count and parent_set_id from icon_sets
-- =====================================================
ALTER TABLE icon_sets DROP COLUMN IF EXISTS copy_count;
ALTER TABLE icon_sets DROP COLUMN IF EXISTS parent_set_id;

-- =====================================================
-- 4. Update fn_search_public_themes to remove copy_count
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
    t.like_count::INTEGER,
    t.created_at
  FROM user_themes t
  JOIN users u ON u.id = t.user_id
  WHERE t.is_public = TRUE
    AND t.is_revoked = FALSE
    AND (p_query IS NULL OR (
      t.name ILIKE '%' || p_query || '%' OR
      t.description ILIKE '%' || p_query || '%' OR
      u.username ILIKE '%' || p_query || '%'
    ))
  ORDER BY
    CASE WHEN p_sort_by = 'popular' THEN t.like_count END DESC NULLS LAST,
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
-- 5. Update fn_search_public_icon_sets to remove copy_count
-- =====================================================
DROP FUNCTION IF EXISTS fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION fn_search_public_icon_sets(
  p_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular',
  p_limit INTEGER DEFAULT 20,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  icon_style TEXT,
  icon_count BIGINT,
  creator_id UUID,
  creator_username TEXT,
  like_count INTEGER,
  created_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    s.id,
    s.name,
    s.description,
    s.icon_style,
    (SELECT COUNT(*) FROM icon_set_items i WHERE i.icon_set_id = s.id) as icon_count,
    s.creator_id,
    u.username as creator_username,
    s.like_count::INTEGER,
    s.created_at
  FROM icon_sets s
  JOIN users u ON u.id = s.creator_id
  WHERE s.is_public = TRUE
    AND s.is_revoked = FALSE
    AND (p_query IS NULL OR (
      s.name ILIKE '%' || p_query || '%' OR
      s.description ILIKE '%' || p_query || '%' OR
      u.username ILIKE '%' || p_query || '%'
    ))
  ORDER BY
    CASE WHEN p_sort_by = 'popular' THEN s.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN s.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'recent' THEN s.created_at END DESC NULLS LAST,
    s.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- =====================================================
-- 6. Update fn_get_icon_sets_for_selection to remove copy_count
-- =====================================================
DROP FUNCTION IF EXISTS fn_get_icon_sets_for_selection(UUID, TEXT, TEXT);

CREATE OR REPLACE FUNCTION fn_get_icon_sets_for_selection(
  p_user_id UUID,
  p_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular'
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  icon_style TEXT,
  icon_count BIGINT,
  creator_username TEXT,
  like_count INTEGER,
  is_mine BOOLEAN,
  is_liked BOOLEAN
) AS $$
BEGIN
  RETURN QUERY
  -- User's own icon sets
  SELECT
    s.id,
    s.name,
    s.description,
    s.icon_style,
    (SELECT COUNT(*) FROM icon_set_items i WHERE i.icon_set_id = s.id) as icon_count,
    u.username as creator_username,
    s.like_count::INTEGER,
    TRUE as is_mine,
    FALSE as is_liked
  FROM icon_sets s
  JOIN users u ON u.id = s.creator_id
  WHERE s.creator_id = p_user_id
    AND (p_query IS NULL OR s.name ILIKE '%' || p_query || '%')

  UNION ALL

  -- Public icon sets (not owned by user)
  SELECT
    s.id,
    s.name,
    s.description,
    s.icon_style,
    (SELECT COUNT(*) FROM icon_set_items i WHERE i.icon_set_id = s.id) as icon_count,
    u.username as creator_username,
    s.like_count::INTEGER,
    FALSE as is_mine,
    EXISTS(SELECT 1 FROM icon_set_likes l WHERE l.icon_set_id = s.id AND l.user_id = p_user_id) as is_liked
  FROM icon_sets s
  JOIN users u ON u.id = s.creator_id
  WHERE s.is_public = TRUE
    AND s.is_revoked = FALSE
    AND s.creator_id != p_user_id
    AND (p_query IS NULL OR s.name ILIKE '%' || p_query || '%')

  ORDER BY
    is_mine DESC,
    CASE WHEN p_sort_by = 'popular' THEN like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN like_count END DESC NULLS LAST,
    name ASC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_icon_sets_for_selection(UUID, TEXT, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_icon_sets_for_selection(UUID, TEXT, TEXT) TO db_app;

-- =====================================================
-- 7. Verify columns are dropped
-- =====================================================
DO $$
BEGIN
  -- Verify user_themes columns dropped
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_themes' AND column_name = 'copied_from_id'
  ) THEN
    RAISE EXCEPTION 'Failed to drop copied_from_id column from user_themes';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_themes' AND column_name = 'is_template'
  ) THEN
    RAISE EXCEPTION 'Failed to drop is_template column from user_themes';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_themes' AND column_name = 'copy_count'
  ) THEN
    RAISE EXCEPTION 'Failed to drop copy_count column from user_themes';
  END IF;

  -- Verify icon_sets columns dropped
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'icon_sets' AND column_name = 'copy_count'
  ) THEN
    RAISE EXCEPTION 'Failed to drop copy_count column from icon_sets';
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'icon_sets' AND column_name = 'parent_set_id'
  ) THEN
    RAISE EXCEPTION 'Failed to drop parent_set_id column from icon_sets';
  END IF;

  RAISE NOTICE 'Successfully removed copy and template features';
END $$;
