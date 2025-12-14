-- Migration 040: Add full-text search to icon_sets
--
-- Problem: Icon set search uses ILIKE '%query%' which cannot use indexes
-- and requires full table scan (O(n)). Themes already has full-text search.
--
-- Fix: Add search_vector column with GIN index for O(log n) search performance.

-- =====================================================
-- 1. Add search_vector column to icon_sets
-- =====================================================
ALTER TABLE icon_sets ADD COLUMN IF NOT EXISTS search_vector tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english',
      COALESCE(name, '') || ' ' ||
      COALESCE(description, '') || ' ' ||
      COALESCE(icon_style, '')
    )
  ) STORED;

-- =====================================================
-- 2. Create GIN index for full-text search
-- =====================================================
CREATE INDEX IF NOT EXISTS idx_icon_sets_search
  ON icon_sets USING GIN(search_vector)
  WHERE is_public = TRUE;

-- =====================================================
-- 3. Update fn_search_public_icon_sets to use full-text search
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
    AND s.is_revoked = FALSE
    AND (
      p_query IS NULL
      OR p_query = ''
      OR s.search_vector @@ plainto_tsquery('english', p_query)
    )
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
