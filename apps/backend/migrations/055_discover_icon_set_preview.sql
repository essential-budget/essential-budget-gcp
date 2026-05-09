-- ============================================================================
-- Migration 055: Add preview icons to fn_get_top_icon_sets for the Discover page.
--
-- The Discover page renders an "Top Icon Sets" group of cards with no visual
-- preview (only name + description + icon count + creator). Adds a preview
-- column carrying up to 5 icons (id, key, svg) per set so the mobile card can
-- render a thumbnail row underneath the text.
--
-- Idempotent: drops the existing function first because the RETURNS TABLE
-- shape is part of the function identity in PostgreSQL.
-- ============================================================================

DROP FUNCTION IF EXISTS public.fn_get_top_icon_sets(uuid, text, integer);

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
        u.username AS creator_username,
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
    GROUP BY s.id, s.name, s.description, s.icon_style, s.icon_count, s.like_count, u.username
    ORDER BY COUNT(sl.user_id) DESC, s.like_count DESC, s.created_at DESC
    LIMIT p_limit;
END;
$$;

ALTER FUNCTION public.fn_get_top_icon_sets(uuid, text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_top_icon_sets(uuid, text, integer) TO db_app;
