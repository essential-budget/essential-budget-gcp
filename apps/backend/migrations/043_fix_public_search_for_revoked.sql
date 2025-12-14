-- Migration: 043_fix_public_search_for_revoked.sql
-- Description: Fix community search to include published themes/icon sets
--              Publishing sets both is_public=TRUE and is_revoked=TRUE, so we should
--              NOT filter out revoked items from public search.
--              The is_revoked flag for public items just means the creator can't edit anymore.

-- =====================================================
-- 1. Update fn_search_public_themes - remove is_revoked filter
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
    -- Note: We do NOT filter by is_revoked here because publishing sets both
    -- is_public=TRUE and is_revoked=TRUE. Revoked just means the creator can't edit.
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
-- 2. Update fn_search_public_icon_sets - remove is_revoked filter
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
    i.id,
    i.name,
    i.description,
    i.icon_style,
    (SELECT COUNT(*) FROM icon_set_items WHERE icon_set_id = i.id) as icon_count,
    i.creator_id,
    u.username as creator_username,
    i.like_count::INTEGER,
    i.created_at
  FROM icon_sets i
  JOIN users u ON u.id = i.creator_id
  WHERE i.is_public = TRUE
    -- Note: We do NOT filter by is_revoked here because publishing sets both
    -- is_public=TRUE and is_revoked=TRUE. Revoked just means the creator can't edit.
    AND (p_query IS NULL OR (
      i.name ILIKE '%' || p_query || '%' OR
      i.description ILIKE '%' || p_query || '%' OR
      i.icon_style ILIKE '%' || p_query || '%' OR
      u.username ILIKE '%' || p_query || '%'
    ))
  ORDER BY
    CASE WHEN p_sort_by = 'popular' THEN i.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN i.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'recent' THEN i.created_at END DESC NULLS LAST,
    i.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER) TO db_app;
