-- Migration: Add download_count column to icon_sets and user_themes
-- This column tracks how many times an icon set or theme has been downloaded

-- 1. Add download_count to icon_sets
ALTER TABLE icon_sets ADD COLUMN IF NOT EXISTS download_count INTEGER DEFAULT 0;

-- 2. Add download_count to user_themes
ALTER TABLE user_themes ADD COLUMN IF NOT EXISTS download_count INTEGER DEFAULT 0;

-- 3. Create indexes for sorting by popularity (downloads + likes)
CREATE INDEX IF NOT EXISTS idx_icon_sets_download_count ON icon_sets(download_count DESC);
CREATE INDEX IF NOT EXISTS idx_user_themes_download_count ON user_themes(download_count DESC);

-- 4. Update fn_search_public_icon_sets to include download_count in results and sorting
CREATE OR REPLACE FUNCTION fn_search_public_icon_sets(
  p_user_id UUID,
  p_search_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular',
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  icon_style TEXT,
  line_thickness TEXT,
  like_count INTEGER,
  download_count INTEGER,
  version INTEGER,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  creator_username TEXT,
  icon_count BIGINT,
  is_liked BOOLEAN,
  is_revoked BOOLEAN
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    s.id,
    s.name,
    s.description,
    s.icon_style,
    s.line_thickness,
    s.like_count,
    s.download_count,
    s.version,
    s.created_at,
    s.updated_at,
    u.username as creator_username,
    (SELECT COUNT(*) FROM icon_set_items i WHERE i.icon_set_id = s.id) as icon_count,
    EXISTS(
      SELECT 1 FROM icon_set_likes l
      WHERE l.icon_set_id = s.id AND l.user_id = p_user_id
    ) as is_liked,
    s.is_revoked
  FROM icon_sets s
  JOIN users u ON u.id = s.creator_id
  WHERE s.is_public = TRUE
    AND s.is_revoked = FALSE
    AND (
      p_search_query IS NULL
      OR s.search_vector @@ websearch_to_tsquery('english', p_search_query)
    )
  ORDER BY
    CASE WHEN p_sort_by = 'popular' THEN s.download_count + s.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'downloads' THEN s.download_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN s.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'newest' THEN s.created_at END DESC NULLS LAST,
    s.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_icon_sets(UUID, TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_icon_sets(UUID, TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- 5. Update fn_search_public_themes to include download_count in results and sorting
CREATE OR REPLACE FUNCTION fn_search_public_themes(
  p_user_id UUID,
  p_search_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular',
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  like_count INTEGER,
  download_count INTEGER,
  version INTEGER,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  creator_username TEXT,
  theme_data JSONB,
  is_liked BOOLEAN,
  is_revoked BOOLEAN
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    t.id,
    t.name,
    t.description,
    t.like_count,
    t.download_count,
    t.version,
    t.created_at,
    t.updated_at,
    u.username as creator_username,
    t.theme_data,
    EXISTS(
      SELECT 1 FROM theme_likes l
      WHERE l.theme_id = t.id AND l.user_id = p_user_id
    ) as is_liked,
    t.is_revoked
  FROM user_themes t
  JOIN users u ON u.id = t.creator_id
  WHERE t.is_public = TRUE
    AND t.is_revoked = FALSE
    AND (
      p_search_query IS NULL
      OR t.search_vector @@ websearch_to_tsquery('english', p_search_query)
    )
  ORDER BY
    CASE WHEN p_sort_by = 'popular' THEN t.download_count + t.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'downloads' THEN t.download_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'likes' THEN t.like_count END DESC NULLS LAST,
    CASE WHEN p_sort_by = 'newest' THEN t.created_at END DESC NULLS LAST,
    t.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_themes(UUID, TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_themes(UUID, TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- Verify columns were added
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'icon_sets' AND column_name = 'download_count'
  ) THEN
    RAISE EXCEPTION 'Failed to add download_count column to icon_sets';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_themes' AND column_name = 'download_count'
  ) THEN
    RAISE EXCEPTION 'Failed to add download_count column to user_themes';
  END IF;

  RAISE NOTICE 'Successfully added download_count columns to icon_sets and user_themes';
END $$;
