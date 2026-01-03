-- Migration 039: Exclude revoked items from public search
--
-- Problem: fn_search_public_themes and fn_search_public_icon_sets don't filter
-- out revoked items, causing users to see and select items that may fail validation.
--
-- Fix: Add `AND is_revoked = FALSE` to both search functions.

-- =====================================================
-- 1. Update fn_search_public_themes to exclude revoked
-- =====================================================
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
    AND t.is_revoked = FALSE  -- Exclude revoked themes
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
-- 2. Update fn_search_public_icon_sets to exclude revoked
-- =====================================================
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
  copy_count INTEGER,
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
    (SELECT COUNT(*) FROM icon_set_items i WHERE i.icon_set_id = s.id AND i.svg IS NOT NULL) as icon_count,
    s.creator_id,
    u.username as creator_username,
    s.copy_count,
    s.like_count,
    s.created_at
  FROM icon_sets s
  JOIN users u ON u.id = s.creator_id
  WHERE s.is_public = TRUE
    AND s.is_revoked = FALSE  -- Exclude revoked icon sets
    AND (p_query IS NULL OR
         s.name ILIKE '%' || p_query || '%' OR
         s.description ILIKE '%' || p_query || '%' OR
         s.icon_style ILIKE '%' || p_query || '%')
  ORDER BY
    CASE WHEN p_sort_by = 'popular' THEN s.copy_count + s.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'copies' THEN s.copy_count END DESC NULLS LAST,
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
-- 3. Also update validation to handle revoked items
-- =====================================================
-- Note: We do NOT block revoked items in validation because:
-- 1. Existing budgets may reference revoked themes/icon sets
-- 2. Revoked items are still usable, just not selectable for NEW budgets
--
-- The fix is only in the search functions to prevent selection of revoked items.
