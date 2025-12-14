-- Migration: 046_fix_search_functions_signature.sql
-- Description: Fix the search functions to use the correct signature (4 params without user_id)
--              and add download_count to the return type.
--              Migration 045 incorrectly created 5-parameter overloads; this fixes that.

-- =====================================================
-- 1. Drop the incorrect 5-parameter overloads from migration 045
-- =====================================================
DROP FUNCTION IF EXISTS fn_search_public_themes(UUID, TEXT, TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS fn_search_public_icon_sets(UUID, TEXT, TEXT, INTEGER, INTEGER);

-- =====================================================
-- 2. Update fn_search_public_themes with download_count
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
  download_count INTEGER,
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
    t.download_count::INTEGER,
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
    CASE WHEN p_sort_by = 'popular' THEN t.download_count + t.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'downloads' THEN t.download_count END DESC NULLS LAST,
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
-- 3. Update fn_search_public_icon_sets with download_count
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
  download_count INTEGER,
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
    i.download_count::INTEGER,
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
    CASE WHEN p_sort_by = 'popular' THEN i.download_count + i.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'downloads' THEN i.download_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN i.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'recent' THEN i.created_at END DESC NULLS LAST,
    i.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER) TO db_app;
