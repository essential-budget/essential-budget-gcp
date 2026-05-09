-- ============================================================================
-- Migration 056: Add palette swatches to fn_get_top_themes for the Discover page.
--
-- The Discover page renders a "Top Themes" group of cards with no visual cue
-- about the theme's actual colors (only name + description + creator). Adds a
-- `palette` JSONB column carrying the full palette (8 to 12 hex/CSS-color
-- values) from the theme's light-variant palette, so the mobile card can
-- render a row of thin color rectangles under the text. Themes without a
-- palette return an empty array.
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
        t.created_at
    FROM user_themes t
    LEFT JOIN users u ON u.id = t.user_id
    LEFT JOIN theme_likes tl ON tl.theme_id = t.id AND tl.created_at >= v_cutoff
    WHERE t.is_public = TRUE
      AND t.like_count > 0
      -- Exclude themes whose palette is missing or empty. The Discover card's
      -- visual hook is the palette swatch row, so a palette-less theme has no
      -- usable preview; surfacing it leaves a blank-looking card.
      AND jsonb_typeof(t.theme_data->'light'->'colors'->'palette') = 'array'
      AND jsonb_array_length(t.theme_data->'light'->'colors'->'palette') > 0
    GROUP BY t.id, t.name, t.description, t.like_count, t.download_count, u.username, t.created_at, t.theme_data
    ORDER BY COUNT(tl.user_id) DESC, t.like_count DESC, t.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_themes(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_themes(uuid, text, integer) TO db_app;
