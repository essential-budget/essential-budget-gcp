-- ============================================================================
-- Migration 111: hide creator attribution on Discover for hidden profiles.
--
-- The community search functions null the creator username when the creator's
-- profile is hidden (profile_visible = FALSE), but the three Discover ranking
-- functions kept selecting u.username unconditionally, so hiding a profile
-- still left a "by @username" by-line on Discover. Align all three with the
-- community-search behavior: attribution renders only while the profile is
-- visible. Each body below matches its previous definition (011 for icons,
-- 055 for icon sets, 063 for themes) except for the creator_username
-- expression and the matching GROUP BY addition.
--
-- Idempotent: CREATE OR REPLACE with unchanged RETURNS TABLE shapes.
-- ============================================================================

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
        CASE WHEN u.profile_visible THEN u.username END AS creator_username
    FROM icon_set_items i
    JOIN icon_sets s ON s.id = i.icon_set_id
    LEFT JOIN users u ON u.id = i.creator_user_id
    LEFT JOIN icon_item_likes il ON il.icon_item_id = i.id AND il.created_at >= v_cutoff
    WHERE s.is_public = TRUE
      AND i.svg IS NOT NULL
      AND i.status = 'generated'
      AND i.like_count > 0
    GROUP BY i.id, i.icon_set_id, s.name, i.key, i.name, i.svg, i.like_count, u.username, u.profile_visible
    ORDER BY COUNT(il.user_id) DESC, i.like_count DESC, i.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_icons(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_icons(uuid, text, integer) TO db_app;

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
    creator_username text,
    preview_icons jsonb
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
        CASE WHEN u.profile_visible THEN u.username END AS creator_username,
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
                    WHERE i.icon_set_id = s.id
                      AND i.status = 'generated'
                      AND i.svg IS NOT NULL
                    ORDER BY i.created_at, i.id
                    LIMIT 5
                ) AS preview
            ),
            '[]'::jsonb
        ) AS preview_icons
    FROM icon_sets s
    LEFT JOIN users u ON u.id = s.creator_id
    LEFT JOIN icon_set_likes sl ON sl.icon_set_id = s.id AND sl.created_at >= v_cutoff
    WHERE s.is_public = TRUE
      AND s.like_count > 0
      AND EXISTS (
        -- exclude orphaned / seed sets with no real generated icons.
        -- Uses the items table directly rather than the denormalized
        -- icon_sets.icon_count column, which can be stale on locally seeded data.
        SELECT 1
        FROM icon_set_items i
        WHERE i.icon_set_id = s.id
          AND i.status = 'generated'
          AND i.svg IS NOT NULL
      )
    GROUP BY s.id, s.name, s.description, s.icon_style, s.icon_count, s.like_count, u.username, u.profile_visible
    ORDER BY COUNT(sl.user_id) DESC, s.like_count DESC, s.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_icon_sets(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_icon_sets(uuid, text, integer) TO db_app;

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
    palette jsonb,
    heading_font text,
    body_font text,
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
        CASE WHEN u.profile_visible THEN u.username END AS creator_username,
        COALESCE(
            t.theme_data->'light'->'colors'->'palette',
            '[]'::jsonb
        ) AS palette,
        -- Pull only string-typed values; a malformed or missing typography
        -- branch returns NULL and the mobile renderer falls through to
        -- the default font stack.
        NULLIF(t.theme_data->'light'->'typography'->>'heading', '') AS heading_font,
        NULLIF(t.theme_data->'light'->'typography'->>'body', '') AS body_font,
        t.created_at
    FROM user_themes t
    LEFT JOIN users u ON u.id = t.user_id
    LEFT JOIN theme_likes tl ON tl.theme_id = t.id AND tl.created_at >= v_cutoff
    WHERE t.is_public = TRUE
      AND t.like_count > 0
      AND jsonb_typeof(t.theme_data->'light'->'colors'->'palette') = 'array'
      AND jsonb_array_length(t.theme_data->'light'->'colors'->'palette') > 0
    GROUP BY t.id, t.name, t.description, t.like_count, t.download_count, u.username, u.profile_visible, t.created_at, t.theme_data
    ORDER BY COUNT(tl.user_id) DESC, t.like_count DESC, t.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_themes(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_themes(uuid, text, integer) TO db_app;
