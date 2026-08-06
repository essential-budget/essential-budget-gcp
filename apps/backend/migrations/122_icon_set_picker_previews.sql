-- Migration 122: Icon-set picker preview icons
--
-- The icon-set picker's Community tab renders rows from
-- fn_search_public_icon_sets, which returned no visual data, so users picked
-- community icon sets by name alone. This adds the same preview_icons column
-- that migration 111 gave fn_get_top_icon_sets for the Discover cards: the
-- set's first five generated icons (id, key, svg), in stable creation order.
--
-- The return table changes, so the old function must be dropped first
-- (CREATE OR REPLACE cannot change a RETURNS TABLE definition). Body is
-- otherwise copied unchanged from migration 112.

DROP FUNCTION IF EXISTS public.fn_search_public_icon_sets(uuid, text, text, integer, integer, boolean, boolean);

CREATE FUNCTION public.fn_search_public_icon_sets(
  p_user_id uuid,
  p_query text DEFAULT NULL::text,
  p_sort_by text DEFAULT 'popular'::text,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0,
  p_bookmarked_only boolean DEFAULT FALSE,
  p_liked_only boolean DEFAULT FALSE
) RETURNS TABLE(id uuid, name text, description text, icon_style text, icon_count integer, creator_id uuid, creator_username text, like_count integer, download_count integer, created_at timestamp with time zone, is_liked boolean, is_bookmarked boolean, preview_icons jsonb, total_count bigint)
    LANGUAGE plpgsql STABLE
    AS $$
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
      -- Return NULL if user deleted OR profile hidden
      CASE
        WHEN u.id IS NULL THEN NULL
        WHEN u.profile_visible = FALSE THEN NULL
        ELSE u.username
      END as creator_username,
      i.like_count,
      i.download_count,
      i.created_at
    FROM icon_sets i
    LEFT JOIN users u ON u.id = i.creator_id
    WHERE i.is_public = TRUE
      AND (
        p_query IS NULL
        OR p_query = ''
        OR i.search_vector @@ plainto_tsquery('english', p_query)
        OR (u.search_vector IS NOT NULL AND u.search_vector @@ plainto_tsquery('english', p_query))
      )
  ),
  flagged_sets AS (
    SELECT
      fs.*,
      CASE WHEN l.icon_set_id IS NOT NULL THEN TRUE ELSE FALSE END as is_liked,
      CASE WHEN b.icon_set_id IS NOT NULL THEN TRUE ELSE FALSE END as is_bookmarked
    FROM filtered_sets fs
    LEFT JOIN icon_set_likes l ON l.icon_set_id = fs.id AND l.user_id = p_user_id
    LEFT JOIN icon_set_bookmarks b ON b.icon_set_id = fs.id AND b.user_id = p_user_id
    WHERE (NOT p_bookmarked_only OR b.icon_set_id IS NOT NULL)
      AND (NOT p_liked_only OR l.icon_set_id IS NOT NULL)
  ),
  sorted_sets AS (
    SELECT
      gs.*,
      COUNT(*) OVER() as total_count
    FROM flagged_sets gs
    ORDER BY
      CASE WHEN p_sort_by = 'popular' THEN gs.download_count + gs.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'downloads' THEN gs.download_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'likes' THEN gs.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'recent' THEN gs.created_at END DESC NULLS LAST,
      gs.created_at DESC
    LIMIT p_limit
    OFFSET p_offset
  )
  SELECT
    ss.id,
    ss.name,
    ss.description,
    ss.icon_style,
    ss.icon_count,
    ss.creator_id,
    ss.creator_username,
    ss.like_count,
    ss.download_count,
    ss.created_at,
    ss.is_liked,
    ss.is_bookmarked,
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', preview.id,
            'key', preview.key,
            'svg', preview.svg
          )
          ORDER BY preview.created_at, preview.id
        )
        FROM (
          SELECT i.id, i.key, i.svg, i.created_at
          FROM icon_set_items i
          WHERE i.icon_set_id = ss.id
            AND i.status = 'generated'
            AND i.svg IS NOT NULL
          ORDER BY i.created_at, i.id
          LIMIT 5
        ) AS preview
      ),
      '[]'::jsonb
    ) AS preview_icons,
    ss.total_count
  FROM sorted_sets ss;
END;
$$;

ALTER FUNCTION public.fn_search_public_icon_sets(uuid, text, text, integer, integer, boolean, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_search_public_icon_sets(uuid, text, text, integer, integer, boolean, boolean) TO db_app;
