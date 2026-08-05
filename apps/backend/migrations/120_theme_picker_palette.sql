-- Migration 120: Theme picker palette and font preview
--
-- The theme picker's Community tab renders rows from fn_search_public_themes,
-- which returned no visual data, so users picked community themes by name and
-- description alone. This adds the same palette / heading_font / body_font
-- columns that migrations 056 and 063 added to fn_get_top_themes for the
-- Discover cards, extracted from the light-mode branch of theme_data.
--
-- The return table changes, so the old function must be dropped first
-- (CREATE OR REPLACE cannot change a RETURNS TABLE definition).

DROP FUNCTION IF EXISTS public.fn_search_public_themes(uuid, text, text, integer, integer, boolean, boolean);

CREATE FUNCTION public.fn_search_public_themes(
  p_user_id uuid,
  p_query text DEFAULT NULL::text,
  p_sort_by text DEFAULT 'popular'::text,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0,
  p_bookmarked_only boolean DEFAULT FALSE,
  p_liked_only boolean DEFAULT FALSE
) RETURNS TABLE(id uuid, name text, description text, creator_id uuid, creator_username text, like_count integer, download_count integer, created_at timestamp with time zone, is_liked boolean, is_bookmarked boolean, palette jsonb, heading_font text, body_font text, total_count bigint)
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RETURN QUERY
  WITH filtered_themes AS (
    SELECT
      t.id,
      t.name,
      t.description,
      t.user_id as creator_id,
      -- Return NULL if user deleted OR profile hidden
      CASE
        WHEN u.id IS NULL THEN NULL
        WHEN u.profile_visible = FALSE THEN NULL
        ELSE u.username
      END as creator_username,
      t.like_count::INTEGER as like_count,
      t.download_count::INTEGER as download_count,
      t.created_at,
      COALESCE(
        t.theme_data->'light'->'colors'->'palette',
        '[]'::jsonb
      ) AS palette,
      -- Pull only string-typed values; a malformed or missing typography
      -- branch returns NULL and the mobile renderer falls through to
      -- the default font stack.
      NULLIF(t.theme_data->'light'->'typography'->>'heading', '') AS heading_font,
      NULLIF(t.theme_data->'light'->'typography'->>'body', '') AS body_font
    FROM user_themes t
    LEFT JOIN users u ON u.id = t.user_id
    WHERE t.is_public = TRUE
      AND (
        p_query IS NULL
        OR p_query = ''
        OR t.search_vector @@ plainto_tsquery('english', p_query)
        OR (u.search_vector IS NOT NULL AND u.search_vector @@ plainto_tsquery('english', p_query))
      )
  ),
  -- Flags resolved and the like/bookmark filter applied here, so the count and
  -- the page below both see only rows the caller asked for.
  flagged_themes AS (
    SELECT
      ft.*,
      CASE WHEN l.theme_id IS NOT NULL THEN TRUE ELSE FALSE END as is_liked,
      CASE WHEN b.theme_id IS NOT NULL THEN TRUE ELSE FALSE END as is_bookmarked
    FROM filtered_themes ft
    LEFT JOIN theme_likes l ON l.theme_id = ft.id AND l.user_id = p_user_id
    LEFT JOIN theme_bookmarks b ON b.theme_id = ft.id AND b.user_id = p_user_id
    WHERE (NOT p_bookmarked_only OR b.theme_id IS NOT NULL)
      AND (NOT p_liked_only OR l.theme_id IS NOT NULL)
  ),
  sorted_themes AS (
    SELECT
      gt.*,
      COUNT(*) OVER() as total_count
    FROM flagged_themes gt
    ORDER BY
      CASE WHEN p_sort_by = 'popular' THEN gt.download_count + gt.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'downloads' THEN gt.download_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'likes' THEN gt.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'recent' THEN gt.created_at END DESC NULLS LAST,
      gt.created_at DESC
    LIMIT p_limit
    OFFSET p_offset
  )
  SELECT
    st.id,
    st.name,
    st.description,
    st.creator_id,
    st.creator_username,
    st.like_count,
    st.download_count,
    st.created_at,
    st.is_liked,
    st.is_bookmarked,
    st.palette,
    st.heading_font,
    st.body_font,
    st.total_count
  FROM sorted_themes st;
END;
$$;

ALTER FUNCTION public.fn_search_public_themes(uuid, text, text, integer, integer, boolean, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_search_public_themes(uuid, text, text, integer, integer, boolean, boolean) TO db_app;
