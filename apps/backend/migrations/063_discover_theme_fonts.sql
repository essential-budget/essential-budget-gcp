-- ============================================================================
-- Migration 063: surface theme typography on Discover Top Themes cards.
--
-- Migration 056 added the palette JSONB column to fn_get_top_themes so the
-- mobile card could render a swatch row. Themes also carry heading/body
-- font names in `theme_data->'light'->'typography'`; this migration adds
-- those alongside the palette so the Discover card can render the title
-- in the theme's heading font and the description/creator in the body
-- font, giving the card a proper preview of the theme's look.
--
-- The fonts come back as nullable text. A theme with no typography
-- specified -- or with non-string heading/body fields -- gets NULLs and
-- the mobile renderer falls through to its default font.
--
-- Idempotent: drops the existing function first because the RETURNS TABLE
-- shape is part of the function identity in PostgreSQL.
-- ============================================================================

DROP FUNCTION IF EXISTS public.fn_get_top_themes(uuid, text, integer);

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
        u.username AS creator_username,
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
    GROUP BY t.id, t.name, t.description, t.like_count, t.download_count, u.username, t.created_at, t.theme_data
    ORDER BY COUNT(tl.user_id) DESC, t.like_count DESC, t.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_themes(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_themes(uuid, text, integer) TO db_app;
