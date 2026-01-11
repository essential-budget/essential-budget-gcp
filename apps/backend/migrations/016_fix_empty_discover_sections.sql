-- Migration: Fix Discover page functions
-- 1. Creates helper function if not exists
-- 2. Creates/replaces all three discover functions with correct 3-parameter signatures
-- 3. Removes HAVING clause so items show even with 0 period-specific likes

-- Helper function to get interval from period string (create if not exists)
CREATE OR REPLACE FUNCTION public.fn_period_to_interval(p_period text)
RETURNS interval
LANGUAGE plpgsql
IMMUTABLE
AS $$
BEGIN
    RETURN CASE p_period
        WHEN 'day' THEN INTERVAL '1 day'
        WHEN 'week' THEN INTERVAL '7 days'
        WHEN 'month' THEN INTERVAL '30 days'
        WHEN 'year' THEN INTERVAL '365 days'
        ELSE INTERVAL '7 days'  -- default to week
    END;
END;
$$;

ALTER FUNCTION public.fn_period_to_interval(text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_period_to_interval(text) TO db_app;

-- Drop old 2-parameter version if exists (from migration 014)
DROP FUNCTION IF EXISTS public.fn_get_top_themes(uuid, integer);

-- 1. fn_get_top_icons (3 parameters: user_id, period, limit)
CREATE OR REPLACE FUNCTION public.fn_get_top_icons(
    p_user_id uuid,
    p_period text DEFAULT 'week',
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
DECLARE
    v_cutoff timestamptz;
BEGIN
    v_cutoff := NOW() - fn_period_to_interval(p_period);

    RETURN QUERY
    SELECT
        i.id,
        i.icon_set_id,
        s.name AS icon_set_name,
        i.key,
        i.name,
        i.svg,
        i.like_count,
        COUNT(il.user_id)::bigint AS period_likes,
        EXISTS(
            SELECT 1 FROM icon_item_likes ul
            WHERE ul.icon_item_id = i.id AND ul.user_id = p_user_id
        ) AS is_liked,
        u.username AS creator_username
    FROM icon_set_items i
    JOIN icon_sets s ON s.id = i.icon_set_id
    LEFT JOIN users u ON u.id = i.creator_user_id
    LEFT JOIN icon_item_likes il ON il.icon_item_id = i.id AND il.created_at >= v_cutoff
    WHERE s.is_public = TRUE
      AND i.svg IS NOT NULL
      AND i.status = 'generated'
      AND i.like_count > 0
    GROUP BY i.id, i.icon_set_id, s.name, i.key, i.name, i.svg, i.like_count, u.username
    ORDER BY COUNT(il.user_id) DESC, i.like_count DESC, i.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_icons(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_icons(uuid, text, integer) TO db_app;

-- 2. fn_get_top_icon_sets (3 parameters: user_id, period, limit)
CREATE OR REPLACE FUNCTION public.fn_get_top_icon_sets(
    p_user_id uuid,
    p_period text DEFAULT 'week',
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
DECLARE
    v_cutoff timestamptz;
BEGIN
    v_cutoff := NOW() - fn_period_to_interval(p_period);

    RETURN QUERY
    SELECT
        s.id,
        s.name,
        s.description,
        s.icon_style,
        s.icon_count,
        s.like_count,
        COUNT(sl.user_id)::bigint AS period_likes,
        EXISTS(
            SELECT 1 FROM icon_set_likes ul
            WHERE ul.icon_set_id = s.id AND ul.user_id = p_user_id
        ) AS is_liked,
        u.username AS creator_username
    FROM icon_sets s
    LEFT JOIN users u ON u.id = s.creator_id
    LEFT JOIN icon_set_likes sl ON sl.icon_set_id = s.id AND sl.created_at >= v_cutoff
    WHERE s.is_public = TRUE
      AND s.like_count > 0
    GROUP BY s.id, s.name, s.description, s.icon_style, s.icon_count, s.like_count, u.username
    ORDER BY COUNT(sl.user_id) DESC, s.like_count DESC, s.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_icon_sets(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_icon_sets(uuid, text, integer) TO db_app;

-- 3. fn_get_top_themes (3 parameters: user_id, period, limit)
CREATE OR REPLACE FUNCTION public.fn_get_top_themes(
    p_user_id uuid,
    p_period text DEFAULT 'week',
    p_limit integer DEFAULT 10
)
RETURNS TABLE (
    id uuid,
    name text,
    description text,
    like_count integer,
    download_count integer,
    period_likes bigint,
    is_liked boolean,
    creator_username text,
    created_at timestamptz
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_cutoff timestamptz;
BEGIN
    v_cutoff := NOW() - fn_period_to_interval(p_period);

    RETURN QUERY
    SELECT
        t.id,
        t.name,
        t.description,
        t.like_count,
        t.download_count,
        COUNT(tl.user_id)::bigint AS period_likes,
        EXISTS(
            SELECT 1 FROM theme_likes ul
            WHERE ul.theme_id = t.id AND ul.user_id = p_user_id
        ) AS is_liked,
        u.username AS creator_username,
        t.created_at
    FROM user_themes t
    LEFT JOIN users u ON u.id = t.user_id
    LEFT JOIN theme_likes tl ON tl.theme_id = t.id AND tl.created_at >= v_cutoff
    WHERE t.is_public = TRUE
      AND t.like_count > 0
    GROUP BY t.id, t.name, t.description, t.like_count, t.download_count, u.username, t.created_at
    ORDER BY COUNT(tl.user_id) DESC, t.like_count DESC, t.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_themes(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_themes(uuid, text, integer) TO db_app;

-- Clean up old "of the day" functions if they exist
DROP FUNCTION IF EXISTS public.fn_get_icon_of_the_day(uuid);
DROP FUNCTION IF EXISTS public.fn_get_icon_set_of_the_day(uuid);
DROP FUNCTION IF EXISTS public.fn_get_theme_of_the_day(uuid);
