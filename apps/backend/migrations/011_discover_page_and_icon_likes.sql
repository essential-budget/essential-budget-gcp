-- Migration: 011_discover_page_and_icon_likes
-- Description: Add Discover page infrastructure with individual icon likes and featured content functions
-- Consolidated from migrations 011-016

-- ============================================================================
-- SECTION 1: Icon Item Likes Table
-- ============================================================================

-- Create icon_item_likes table (parallels icon_set_likes)
CREATE TABLE IF NOT EXISTS public.icon_item_likes (
    user_id uuid NOT NULL,
    icon_item_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);

ALTER TABLE public.icon_item_likes OWNER TO db_owner;
GRANT SELECT, INSERT, DELETE ON public.icon_item_likes TO db_app;

-- Primary key (user can only like an icon once)
ALTER TABLE ONLY public.icon_item_likes
    DROP CONSTRAINT IF EXISTS icon_item_likes_pkey;
ALTER TABLE ONLY public.icon_item_likes
    ADD CONSTRAINT icon_item_likes_pkey PRIMARY KEY (user_id, icon_item_id);

-- Index for efficient lookup by icon item
CREATE INDEX IF NOT EXISTS idx_icon_item_likes_item ON public.icon_item_likes USING btree (icon_item_id);

-- Index for time-based queries (featured content)
CREATE INDEX IF NOT EXISTS idx_icon_item_likes_created ON public.icon_item_likes USING btree (created_at);

-- Foreign keys
ALTER TABLE ONLY public.icon_item_likes
    DROP CONSTRAINT IF EXISTS icon_item_likes_user_id_fkey;
ALTER TABLE ONLY public.icon_item_likes
    ADD CONSTRAINT icon_item_likes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.icon_item_likes
    DROP CONSTRAINT IF EXISTS icon_item_likes_icon_item_id_fkey;
ALTER TABLE ONLY public.icon_item_likes
    ADD CONSTRAINT icon_item_likes_icon_item_id_fkey FOREIGN KEY (icon_item_id) REFERENCES public.icon_set_items(id) ON DELETE CASCADE;

-- Add like_count column to icon_set_items
ALTER TABLE public.icon_set_items ADD COLUMN IF NOT EXISTS like_count integer DEFAULT 0 NOT NULL;

-- Trigger function for automatic like count updates
CREATE OR REPLACE FUNCTION public.fn_trigger_icon_item_like_count() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE icon_set_items SET like_count = like_count + 1 WHERE id = NEW.icon_item_id;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE icon_set_items SET like_count = like_count - 1 WHERE id = OLD.icon_item_id;
  END IF;
  RETURN NULL;
END;
$$;

ALTER FUNCTION public.fn_trigger_icon_item_like_count() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_trigger_icon_item_like_count() TO db_app;

-- Create trigger on icon_item_likes table
DROP TRIGGER IF EXISTS trg_icon_item_like_count ON public.icon_item_likes;
CREATE TRIGGER trg_icon_item_like_count
    AFTER INSERT OR DELETE ON public.icon_item_likes
    FOR EACH ROW EXECUTE FUNCTION public.fn_trigger_icon_item_like_count();

-- Add index on icon_set_likes.created_at for time-based queries
CREATE INDEX IF NOT EXISTS idx_icon_set_likes_created ON public.icon_set_likes USING btree (created_at);

-- ============================================================================
-- SECTION 2: Helper Function for Time Periods
-- ============================================================================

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

-- ============================================================================
-- SECTION 3: Featured Content Functions (Discover Page)
-- ============================================================================

-- Drop old function signatures that may conflict
DROP FUNCTION IF EXISTS public.fn_get_top_themes(uuid, integer);

-- Get top icons by likes within time period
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

-- Get top icon sets by likes within time period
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

-- Get top themes by likes within time period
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

-- ============================================================================
-- SECTION 4: Optimized Icon Set Query Function
-- ============================================================================

-- Drop the function first (for clean replacement)
DROP FUNCTION IF EXISTS fn_get_icon_set_with_icons(uuid, uuid);

-- Combined function to fetch icon set metadata, icons, and version in one query
-- Returns NULL if user doesn't have access to the icon set
CREATE OR REPLACE FUNCTION fn_get_icon_set_with_icons(
  p_user_id uuid,
  p_icon_set_id uuid
) RETURNS TABLE (
  -- Icon set metadata
  set_id uuid,
  set_name text,
  set_description text,
  set_icon_style text,
  set_line_thickness text,
  set_corner_smoothing smallint,
  set_is_public boolean,
  set_is_revoked boolean,
  set_like_count integer,
  set_download_count integer,
  set_creator_id uuid,
  set_creator_username text,
  set_created_at timestamptz,
  set_updated_at timestamptz,
  -- Version info
  base_version integer,
  user_version integer,
  cache_key text,
  -- Icon data (NULL for the metadata row)
  icon_id uuid,
  icon_key text,
  icon_name text,
  icon_description text,
  icon_svg text,
  icon_status text,
  icon_is_override boolean,
  icon_is_addition boolean,
  icon_base_id uuid,
  icon_override_id uuid,
  icon_text_moderated_at timestamptz,
  icon_moderated_at timestamptz,
  icon_moderated_ai_prompt text,
  icon_creator_user_id uuid,
  icon_creator_username text,
  icon_created_at timestamptz,
  icon_category text,
  icon_tags text[],
  icon_expanded_description text,
  icon_corner_smoothing smallint,
  icon_like_count integer,
  icon_is_liked boolean
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_can_view boolean;
  v_base_version integer;
  v_user_version integer;
  v_set_corner_smoothing smallint;
BEGIN
  -- Check if user can view this icon set
  v_can_view := fn_user_can_view_icon_set(p_user_id, p_icon_set_id);

  IF NOT v_can_view THEN
    RETURN; -- Return empty result set if no access
  END IF;

  -- Get version info
  SELECT s.version, s.corner_smoothing
  INTO v_base_version, v_set_corner_smoothing
  FROM icon_sets s WHERE s.id = p_icon_set_id;

  SELECT COALESCE(c.overrides_version, 0)
  INTO v_user_version
  FROM user_icon_set_cache_state c
  WHERE c.user_id = p_user_id AND c.icon_set_id = p_icon_set_id;

  v_user_version := COALESCE(v_user_version, 0);

  -- Return icon set metadata as first row (with NULL icon fields)
  RETURN QUERY
  SELECT
    s.id,
    s.name::text,
    s.description::text,
    s.icon_style::text,
    s.line_thickness::text,
    s.corner_smoothing,
    s.is_public,
    s.is_revoked,
    s.like_count::integer,
    s.download_count::integer,
    s.creator_id,
    u.username::text,
    s.created_at,
    s.updated_at,
    -- Version info
    v_base_version,
    v_user_version,
    (p_icon_set_id || ':' || v_base_version || ':' || v_user_version)::text,
    -- NULL icon fields for metadata row
    NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text, NULL::text,
    NULL::boolean, NULL::boolean, NULL::uuid, NULL::uuid,
    NULL::timestamptz, NULL::timestamptz, NULL::text,
    NULL::uuid, NULL::text, NULL::timestamptz,
    NULL::text, NULL::text[], NULL::text, NULL::smallint,
    NULL::integer, NULL::boolean
  FROM icon_sets s
  LEFT JOIN users u ON u.id = s.creator_id
  WHERE s.id = p_icon_set_id;

  -- Return icon rows
  RETURN QUERY
  WITH base_icons AS (
    SELECT
      b.id,
      b.key,
      b.name,
      b.description::text as description,
      b.svg,
      b.status,
      b.text_moderated_at,
      b.moderated_at,
      b.moderated_ai_prompt,
      b.creator_user_id,
      b.created_at,
      b.category,
      b.tags,
      b.expanded_description,
      b.corner_smoothing,
      b.like_count
    FROM icon_set_items b
    WHERE b.icon_set_id = p_icon_set_id
  ),
  user_overrides AS (
    SELECT
      o.id,
      o.base_icon_id,
      o.key,
      o.name,
      o.description::text as description,
      o.svg,
      o.is_hidden,
      o.text_moderated_at,
      o.moderated_at,
      o.moderated_ai_prompt,
      o.created_at,
      o.category,
      o.tags
    FROM user_icon_overrides o
    WHERE o.user_id = p_user_id
      AND o.icon_set_id = p_icon_set_id
      AND o.is_addition = FALSE
  )
  -- Base icons with potential overrides (hidden ones excluded)
  SELECT
    NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text, NULL::smallint,
    NULL::boolean, NULL::boolean, NULL::integer, NULL::integer, NULL::uuid, NULL::text,
    NULL::timestamptz, NULL::timestamptz,
    NULL::integer, NULL::integer, NULL::text,
    -- Icon data
    b.id,
    b.key,
    COALESCE(o.name, b.name)::text,
    COALESCE(o.description, b.description)::text,
    COALESCE(o.svg, b.svg)::text,
    b.status::text,
    (o.id IS NOT NULL),
    FALSE,
    b.id,
    o.id,
    COALESCE(o.text_moderated_at, b.text_moderated_at),
    COALESCE(o.moderated_at, b.moderated_at),
    COALESCE(o.moderated_ai_prompt, b.moderated_ai_prompt)::text,
    b.creator_user_id,
    ub.username::text,
    COALESCE(o.created_at, b.created_at),
    COALESCE(o.category, b.category)::text,
    COALESCE(o.tags, b.tags),
    b.expanded_description::text,
    COALESCE(b.corner_smoothing, v_set_corner_smoothing),
    b.like_count,
    (il.user_id IS NOT NULL)
  FROM base_icons b
  LEFT JOIN user_overrides o ON o.base_icon_id = b.id
  LEFT JOIN users ub ON ub.id = b.creator_user_id
  LEFT JOIN icon_item_likes il ON il.icon_item_id = b.id AND il.user_id = p_user_id
  WHERE COALESCE(o.is_hidden, FALSE) = FALSE

  UNION ALL

  -- User additions (no like data since they're user-specific, not community)
  SELECT
    NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text, NULL::smallint,
    NULL::boolean, NULL::boolean, NULL::integer, NULL::integer, NULL::uuid, NULL::text,
    NULL::timestamptz, NULL::timestamptz,
    NULL::integer, NULL::integer, NULL::text,
    -- Icon data
    NULL::uuid,
    a.key,
    a.name::text,
    a.description::text,
    a.svg::text,
    'generated'::text,
    FALSE,
    TRUE,
    NULL::uuid,
    a.id,
    a.text_moderated_at,
    a.moderated_at,
    a.moderated_ai_prompt::text,
    a.user_id,
    ua.username::text,
    a.created_at,
    a.category::text,
    a.tags,
    NULL::text,
    v_set_corner_smoothing,
    0,
    FALSE
  FROM user_icon_overrides a
  JOIN users ua ON ua.id = a.user_id
  WHERE a.user_id = p_user_id
    AND a.icon_set_id = p_icon_set_id
    AND a.is_addition = TRUE
    AND a.is_hidden = FALSE

  ORDER BY 20, 19;  -- icon_name, icon_key (column positions for UNION compatibility)
END;
$$;

ALTER FUNCTION fn_get_icon_set_with_icons(uuid, uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_icon_set_with_icons(uuid, uuid) TO db_app;

-- ============================================================================
-- SECTION 5: Frontend Errors Table Grants
-- ============================================================================

-- Set owner to db_owner (idempotent)
ALTER TABLE frontend_errors OWNER TO db_owner;

-- Grant CRUD permissions to db_app
GRANT SELECT, INSERT, UPDATE, DELETE ON frontend_errors TO db_app;
