-- Migration: Fix featured content functions to use total likes
-- The previous implementation required likes within the period, which meant
-- content with likes outside the window wouldn't appear. Now we show content
-- based on total like_count, ordered by likes.

-- 1. Fix fn_get_top_icons to show icons based on total likes
CREATE OR REPLACE FUNCTION public.fn_get_top_icons(
    p_user_id uuid,
    p_period text DEFAULT 'week',  -- kept for API compatibility but not used for filtering
    p_limit integer DEFAULT 10
)
RETURNS TABLE (
    id uuid,
    icon_set_id uuid,
    icon_set_name text,
    key text,
    name text,
    svg text,
    like_count integer,
    period_likes bigint,
    is_liked boolean,
    creator_username text
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN QUERY
    SELECT
        i.id,
        i.icon_set_id,
        s.name AS icon_set_name,
        i.key,
        i.name,
        i.svg,
        i.like_count,
        i.like_count::bigint AS period_likes,  -- Use total likes for period_likes too
        EXISTS(
            SELECT 1 FROM icon_item_likes ul
            WHERE ul.icon_item_id = i.id AND ul.user_id = p_user_id
        ) AS is_liked,
        u.username AS creator_username
    FROM icon_set_items i
    JOIN icon_sets s ON s.id = i.icon_set_id
    LEFT JOIN users u ON u.id = i.creator_user_id
    WHERE s.is_public = TRUE
      AND i.svg IS NOT NULL
      AND i.status = 'generated'
      AND i.like_count > 0
    ORDER BY i.like_count DESC, i.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_icons(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_icons(uuid, text, integer) TO db_app;

-- 2. Fix fn_get_top_icon_sets to show icon sets based on total likes
CREATE OR REPLACE FUNCTION public.fn_get_top_icon_sets(
    p_user_id uuid,
    p_period text DEFAULT 'week',  -- kept for API compatibility but not used for filtering
    p_limit integer DEFAULT 10
)
RETURNS TABLE (
    id uuid,
    name text,
    description text,
    icon_style text,
    icon_count integer,
    like_count integer,
    period_likes bigint,
    is_liked boolean,
    creator_username text
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN QUERY
    SELECT
        s.id,
        s.name,
        s.description,
        s.icon_style,
        s.icon_count,
        s.like_count,
        s.like_count::bigint AS period_likes,  -- Use total likes for period_likes too
        EXISTS(
            SELECT 1 FROM icon_set_likes ul
            WHERE ul.icon_set_id = s.id AND ul.user_id = p_user_id
        ) AS is_liked,
        u.username AS creator_username
    FROM icon_sets s
    LEFT JOIN users u ON u.id = s.creator_id
    WHERE s.is_public = TRUE
      AND s.like_count > 0
    ORDER BY s.like_count DESC, s.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_icon_sets(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_icon_sets(uuid, text, integer) TO db_app;

-- 3. Add fn_get_top_themes to show themes based on total likes
CREATE OR REPLACE FUNCTION public.fn_get_top_themes(
    p_user_id uuid,
    p_limit integer DEFAULT 10
)
RETURNS TABLE (
    id uuid,
    name text,
    description text,
    like_count integer,
    download_count integer,
    is_liked boolean,
    creator_username text,
    created_at timestamptz
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
    RETURN QUERY
    SELECT
        t.id,
        t.name,
        t.description,
        t.like_count,
        t.download_count,
        EXISTS(
            SELECT 1 FROM theme_likes tl
            WHERE tl.theme_id = t.id AND tl.user_id = p_user_id
        ) AS is_liked,
        u.username AS creator_username,
        t.created_at
    FROM user_themes t
    LEFT JOIN users u ON u.id = t.user_id
    WHERE t.is_public = TRUE
      AND t.like_count > 0
    ORDER BY t.like_count DESC, t.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_themes(uuid, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_themes(uuid, integer) TO db_app;

-- ============================================================================
-- "OF THE DAY" FUNCTIONS
-- These use a deterministic rotation based on the current date
-- so all users see the same featured item each day
-- ============================================================================

-- 4. Get Icon of the Day (deterministic daily rotation)
CREATE OR REPLACE FUNCTION public.fn_get_icon_of_the_day(
    p_user_id uuid
)
RETURNS TABLE (
    id uuid,
    icon_set_id uuid,
    icon_set_name text,
    key text,
    name text,
    svg text,
    like_count integer,
    is_liked boolean,
    creator_username text
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_day_offset integer;
    v_total_count integer;
BEGIN
    -- Get count of eligible icons
    SELECT COUNT(*)::integer INTO v_total_count
    FROM icon_set_items i
    JOIN icon_sets s ON s.id = i.icon_set_id
    WHERE s.is_public = TRUE
      AND i.svg IS NOT NULL
      AND i.status = 'generated'
      AND i.like_count > 0;

    -- If no content, return empty
    IF v_total_count = 0 THEN
        RETURN;
    END IF;

    -- Calculate deterministic offset based on date (rotates through all items)
    v_day_offset := (EXTRACT(DOY FROM CURRENT_DATE)::integer % v_total_count);

    RETURN QUERY
    SELECT
        i.id,
        i.icon_set_id,
        s.name AS icon_set_name,
        i.key,
        i.name,
        i.svg,
        i.like_count,
        EXISTS(
            SELECT 1 FROM icon_item_likes ul
            WHERE ul.icon_item_id = i.id AND ul.user_id = p_user_id
        ) AS is_liked,
        u.username AS creator_username
    FROM icon_set_items i
    JOIN icon_sets s ON s.id = i.icon_set_id
    LEFT JOIN users u ON u.id = i.creator_user_id
    WHERE s.is_public = TRUE
      AND i.svg IS NOT NULL
      AND i.status = 'generated'
      AND i.like_count > 0
    ORDER BY i.like_count DESC, i.created_at DESC
    OFFSET v_day_offset
    LIMIT 1;
END;
$$;

ALTER FUNCTION public.fn_get_icon_of_the_day(uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_icon_of_the_day(uuid) TO db_app;

-- 5. Get Icon Set of the Day (deterministic daily rotation)
CREATE OR REPLACE FUNCTION public.fn_get_icon_set_of_the_day(
    p_user_id uuid
)
RETURNS TABLE (
    id uuid,
    name text,
    description text,
    icon_style text,
    icon_count integer,
    like_count integer,
    is_liked boolean,
    creator_username text
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_day_offset integer;
    v_total_count integer;
BEGIN
    -- Get count of eligible icon sets
    SELECT COUNT(*)::integer INTO v_total_count
    FROM icon_sets s
    WHERE s.is_public = TRUE
      AND s.like_count > 0;

    -- If no content, return empty
    IF v_total_count = 0 THEN
        RETURN;
    END IF;

    -- Calculate deterministic offset based on date (rotates through all items)
    -- Use different offset pattern than icons for variety
    v_day_offset := ((EXTRACT(DOY FROM CURRENT_DATE)::integer + 7) % v_total_count);

    RETURN QUERY
    SELECT
        s.id,
        s.name,
        s.description,
        s.icon_style,
        s.icon_count,
        s.like_count,
        EXISTS(
            SELECT 1 FROM icon_set_likes ul
            WHERE ul.icon_set_id = s.id AND ul.user_id = p_user_id
        ) AS is_liked,
        u.username AS creator_username
    FROM icon_sets s
    LEFT JOIN users u ON u.id = s.creator_id
    WHERE s.is_public = TRUE
      AND s.like_count > 0
    ORDER BY s.like_count DESC, s.created_at DESC
    OFFSET v_day_offset
    LIMIT 1;
END;
$$;

ALTER FUNCTION public.fn_get_icon_set_of_the_day(uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_icon_set_of_the_day(uuid) TO db_app;

-- 6. Get Theme of the Day (deterministic daily rotation)
CREATE OR REPLACE FUNCTION public.fn_get_theme_of_the_day(
    p_user_id uuid
)
RETURNS TABLE (
    id uuid,
    name text,
    description text,
    like_count integer,
    download_count integer,
    is_liked boolean,
    creator_username text
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_day_offset integer;
    v_total_count integer;
BEGIN
    -- Get count of eligible themes
    SELECT COUNT(*)::integer INTO v_total_count
    FROM user_themes t
    WHERE t.is_public = TRUE
      AND t.like_count > 0;

    -- If no content, return empty
    IF v_total_count = 0 THEN
        RETURN;
    END IF;

    -- Calculate deterministic offset based on date (rotates through all items)
    -- Use different offset pattern for variety
    v_day_offset := ((EXTRACT(DOY FROM CURRENT_DATE)::integer + 14) % v_total_count);

    RETURN QUERY
    SELECT
        t.id,
        t.name,
        t.description,
        t.like_count,
        t.download_count,
        EXISTS(
            SELECT 1 FROM theme_likes tl
            WHERE tl.theme_id = t.id AND tl.user_id = p_user_id
        ) AS is_liked,
        u.username AS creator_username
    FROM user_themes t
    LEFT JOIN users u ON u.id = t.user_id
    WHERE t.is_public = TRUE
      AND t.like_count > 0
    ORDER BY t.like_count DESC, t.created_at DESC
    OFFSET v_day_offset
    LIMIT 1;
END;
$$;

ALTER FUNCTION public.fn_get_theme_of_the_day(uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_theme_of_the_day(uuid) TO db_app;
