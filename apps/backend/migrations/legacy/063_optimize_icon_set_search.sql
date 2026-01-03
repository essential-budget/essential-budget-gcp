-- Migration 063: Optimize icon set search performance
--
-- Problem: The /api/icon-sets/public endpoint takes ~1 second due to:
--   1. Correlated subquery for icon_count (SELECT COUNT(*) per row)
--   2. ILIKE search instead of full-text search (migration 046 regressed this)
--   3. Separate queries for user likes/bookmarks
--   4. Separate query for total count
--
-- Fix:
--   1. Add denormalized icon_count column with trigger to maintain it
--   2. Restore full-text search using search_vector GIN index
--   3. Include likes/bookmarks in main query via LEFT JOIN
--   4. Include total count via COUNT(*) OVER() window function

-- =====================================================
-- 1. Add icon_count column to icon_sets
-- =====================================================
ALTER TABLE icon_sets ADD COLUMN IF NOT EXISTS icon_count INTEGER DEFAULT 0;

-- =====================================================
-- 2. Populate icon_count with current values
-- =====================================================
UPDATE icon_sets s
SET icon_count = (
  SELECT COUNT(*)::INTEGER
  FROM icon_set_items i
  WHERE i.icon_set_id = s.id
);

-- =====================================================
-- 3. Create trigger function to maintain icon_count
-- =====================================================
CREATE OR REPLACE FUNCTION fn_trigger_update_icon_set_icon_count()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE icon_sets
    SET icon_count = icon_count + 1
    WHERE id = NEW.icon_set_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE icon_sets
    SET icon_count = icon_count - 1
    WHERE id = OLD.icon_set_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_update_icon_set_icon_count() OWNER TO db_owner;

-- =====================================================
-- 4. Create trigger on icon_set_items
-- =====================================================
DROP TRIGGER IF EXISTS trg_update_icon_set_icon_count ON icon_set_items;

CREATE TRIGGER trg_update_icon_set_icon_count
AFTER INSERT OR DELETE ON icon_set_items
FOR EACH ROW
EXECUTE FUNCTION fn_trigger_update_icon_set_icon_count();

-- =====================================================
-- 5. Create optimized fn_search_public_icon_sets
--    - Uses denormalized icon_count (no subquery)
--    - Uses full-text search via search_vector
--    - Includes user likes/bookmarks via LEFT JOIN
--    - Includes total count via window function
-- =====================================================
DROP FUNCTION IF EXISTS fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION fn_search_public_icon_sets(
  p_user_id UUID,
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
  icon_count INTEGER,
  creator_id UUID,
  creator_username TEXT,
  like_count INTEGER,
  download_count INTEGER,
  created_at TIMESTAMPTZ,
  is_liked BOOLEAN,
  is_bookmarked BOOLEAN,
  total_count BIGINT
) AS $$
BEGIN
  RETURN QUERY
  WITH filtered_sets AS (
    SELECT
      i.id,
      i.name,
      i.description,
      i.icon_style,
      i.icon_count,
      i.creator_id,
      u.username as creator_username,
      i.like_count,
      i.download_count,
      i.created_at
    FROM icon_sets i
    JOIN users u ON u.id = i.creator_id
    WHERE i.is_public = TRUE
      AND (
        p_query IS NULL
        OR p_query = ''
        OR i.search_vector @@ plainto_tsquery('english', p_query)
        OR u.search_vector @@ plainto_tsquery('english', p_query)
      )
  ),
  sorted_sets AS (
    SELECT
      fs.*,
      CASE WHEN l.icon_set_id IS NOT NULL THEN TRUE ELSE FALSE END as is_liked,
      CASE WHEN b.icon_set_id IS NOT NULL THEN TRUE ELSE FALSE END as is_bookmarked,
      COUNT(*) OVER() as total_count
    FROM filtered_sets fs
    LEFT JOIN icon_set_likes l ON l.icon_set_id = fs.id AND l.user_id = p_user_id
    LEFT JOIN icon_set_bookmarks b ON b.icon_set_id = fs.id AND b.user_id = p_user_id
    ORDER BY
      CASE WHEN p_sort_by = 'popular' THEN fs.download_count + fs.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'downloads' THEN fs.download_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'likes' THEN fs.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'recent' THEN fs.created_at END DESC NULLS LAST,
      fs.created_at DESC
    LIMIT p_limit
    OFFSET p_offset
  )
  SELECT * FROM sorted_sets;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_icon_sets(UUID, TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_icon_sets(UUID, TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- =====================================================
-- 6. Create index for popular sorting
-- =====================================================
CREATE INDEX IF NOT EXISTS idx_icon_sets_public_popularity
  ON icon_sets(is_public, (download_count + like_count) DESC, created_at DESC)
  WHERE is_public = TRUE;

-- =====================================================
-- 7. Add missing index for budget_access email lookups
--    Queries use LOWER(shared_with_email) = LOWER(email)
-- =====================================================
CREATE INDEX IF NOT EXISTS idx_budget_access_email_lower
  ON budget_access(LOWER(shared_with_email))
  WHERE shared_with_email IS NOT NULL;

-- =====================================================
-- 8. Add full-text search to users table for username
--    Reusable across icon sets, themes, public budgets
-- =====================================================
ALTER TABLE users ADD COLUMN IF NOT EXISTS search_vector tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english', COALESCE(username, ''))
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_users_search
  ON users USING GIN(search_vector)
  WHERE username IS NOT NULL;

-- =====================================================
-- 9. Add full-text search to user_themes table
-- =====================================================
ALTER TABLE user_themes ADD COLUMN IF NOT EXISTS search_vector tsvector
  GENERATED ALWAYS AS (
    to_tsvector('english',
      COALESCE(name, '') || ' ' ||
      COALESCE(description, '')
    )
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_user_themes_search
  ON user_themes USING GIN(search_vector)
  WHERE is_public = TRUE;

-- =====================================================
-- 10. Create optimized fn_search_public_themes
--     - Uses full-text search via search_vector
--     - Uses users.search_vector for username search
--     - Includes user likes/bookmarks via LEFT JOIN
--     - Includes total count via window function
-- =====================================================
DROP FUNCTION IF EXISTS fn_search_public_themes(TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION fn_search_public_themes(
  p_user_id UUID,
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
  created_at TIMESTAMPTZ,
  is_liked BOOLEAN,
  is_bookmarked BOOLEAN,
  total_count BIGINT
) AS $$
BEGIN
  RETURN QUERY
  WITH filtered_themes AS (
    SELECT
      t.id,
      t.name,
      t.description,
      t.user_id as creator_id,
      u.username as creator_username,
      t.like_count::INTEGER as like_count,
      t.download_count::INTEGER as download_count,
      t.created_at
    FROM user_themes t
    JOIN users u ON u.id = t.user_id
    WHERE t.is_public = TRUE
      AND (
        p_query IS NULL
        OR p_query = ''
        OR t.search_vector @@ plainto_tsquery('english', p_query)
        OR u.search_vector @@ plainto_tsquery('english', p_query)
      )
  ),
  sorted_themes AS (
    SELECT
      ft.*,
      CASE WHEN l.theme_id IS NOT NULL THEN TRUE ELSE FALSE END as is_liked,
      CASE WHEN b.theme_id IS NOT NULL THEN TRUE ELSE FALSE END as is_bookmarked,
      COUNT(*) OVER() as total_count
    FROM filtered_themes ft
    LEFT JOIN theme_likes l ON l.theme_id = ft.id AND l.user_id = p_user_id
    LEFT JOIN theme_bookmarks b ON b.theme_id = ft.id AND b.user_id = p_user_id
    ORDER BY
      CASE WHEN p_sort_by = 'popular' THEN ft.download_count + ft.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'downloads' THEN ft.download_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'likes' THEN ft.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'recent' THEN ft.created_at END DESC NULLS LAST,
      ft.created_at DESC
    LIMIT p_limit
    OFFSET p_offset
  )
  SELECT * FROM sorted_themes;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_themes(UUID, TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_themes(UUID, TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- =====================================================
-- 11. Create index for theme popularity sorting
-- =====================================================
CREATE INDEX IF NOT EXISTS idx_user_themes_public_popularity
  ON user_themes(is_public, (download_count + like_count) DESC, created_at DESC)
  WHERE is_public = TRUE;
