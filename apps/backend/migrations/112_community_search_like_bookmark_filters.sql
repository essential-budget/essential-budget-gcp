-- Community search: filter by bookmark and like inside the query.
--
-- Both search functions paginate (LIMIT/OFFSET) and count (COUNT(*) OVER())
-- over the full public set, and the repository then filtered the returned page
-- in application code. That gave two wrong answers whenever a filter was on:
-- a "page" of 20 could come back holding 3 rows, and total_count reported the
-- unfiltered total, so the caller could not tell how many matches existed or
-- page through them. The Bookmarked filter shipped that way; rather than let
-- the new Liked filter inherit it, both move into SQL here.
--
-- The filter has to be applied BEFORE the window count and the LIMIT, which is
-- why the like/bookmark joins move up into their own CTE.
--
-- Signature change (two new trailing params), so the old functions are dropped
-- rather than replaced: CREATE OR REPLACE cannot change a signature, and
-- adding parameters would leave an overload behind for callers to resolve
-- ambiguously.

DROP FUNCTION IF EXISTS public.fn_search_public_themes(uuid, text, text, integer, integer);

CREATE OR REPLACE FUNCTION public.fn_search_public_themes(
  p_user_id uuid,
  p_query text DEFAULT NULL::text,
  p_sort_by text DEFAULT 'popular'::text,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0,
  p_bookmarked_only boolean DEFAULT FALSE,
  p_liked_only boolean DEFAULT FALSE
) RETURNS TABLE(id uuid, name text, description text, creator_id uuid, creator_username text, like_count integer, download_count integer, created_at timestamp with time zone, is_liked boolean, is_bookmarked boolean, total_count bigint)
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
      t.created_at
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
    st.total_count
  FROM sorted_themes st;
END;
$$;

ALTER FUNCTION public.fn_search_public_themes(uuid, text, text, integer, integer, boolean, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_search_public_themes(uuid, text, text, integer, integer, boolean, boolean) TO db_app;

DROP FUNCTION IF EXISTS public.fn_search_public_icon_sets(uuid, text, text, integer, integer);

CREATE OR REPLACE FUNCTION public.fn_search_public_icon_sets(
  p_user_id uuid,
  p_query text DEFAULT NULL::text,
  p_sort_by text DEFAULT 'popular'::text,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0,
  p_bookmarked_only boolean DEFAULT FALSE,
  p_liked_only boolean DEFAULT FALSE
) RETURNS TABLE(id uuid, name text, description text, icon_style text, icon_count integer, creator_id uuid, creator_username text, like_count integer, download_count integer, created_at timestamp with time zone, is_liked boolean, is_bookmarked boolean, total_count bigint)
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
    ss.total_count
  FROM sorted_sets ss;
END;
$$;

ALTER FUNCTION public.fn_search_public_icon_sets(uuid, text, text, integer, integer, boolean, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_search_public_icon_sets(uuid, text, text, integer, integer, boolean, boolean) TO db_app;
