-- Migration: 011_fn_get_icon_set_with_icons
-- Description: Combined function to fetch icon set metadata, icons, and version in one query
-- This reduces 3 database round-trips to 1 for the GET /api/icon-sets/:id endpoint

-- Drop the function if it exists (for re-runnability)
DROP FUNCTION IF EXISTS fn_get_icon_set_with_icons(uuid, uuid);

-- Create combined function that returns icon set metadata, effective icons, and version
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
  -- Icon like data (for community icons)
  icon_id uuid,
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
    NULL::text, NULL::text, NULL::text, NULL::text, NULL::text,
    NULL::boolean, NULL::boolean, NULL::uuid, NULL::uuid,
    NULL::timestamptz, NULL::timestamptz, NULL::text,
    NULL::uuid, NULL::text, NULL::timestamptz,
    NULL::text, NULL::text[], NULL::text, NULL::smallint,
    NULL::uuid, NULL::integer, NULL::boolean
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
      COALESCE(b.like_count, 0) as like_count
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
    -- Icon like data
    b.id,
    b.like_count::integer,
    (il.user_id IS NOT NULL)
  FROM base_icons b
  LEFT JOIN user_overrides o ON o.base_icon_id = b.id
  LEFT JOIN users ub ON ub.id = b.creator_user_id
  LEFT JOIN icon_item_likes il ON il.icon_item_id = b.id AND il.user_id = p_user_id
  WHERE COALESCE(o.is_hidden, FALSE) = FALSE

  UNION ALL

  -- User additions
  SELECT
    NULL::uuid, NULL::text, NULL::text, NULL::text, NULL::text, NULL::smallint,
    NULL::boolean, NULL::boolean, NULL::integer, NULL::integer, NULL::uuid, NULL::text,
    NULL::timestamptz, NULL::timestamptz,
    NULL::integer, NULL::integer, NULL::text,
    -- Icon data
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
    -- Icon like data (user additions don't have likes)
    NULL::uuid,
    0::integer,
    FALSE
  FROM user_icon_overrides a
  JOIN users ua ON ua.id = a.user_id
  WHERE a.user_id = p_user_id
    AND a.icon_set_id = p_icon_set_id
    AND a.is_addition = TRUE
    AND a.is_hidden = FALSE

  ORDER BY 19, 18;  -- icon_name, icon_key (column positions for UNION compatibility)
END;
$$;

-- Set ownership and permissions
ALTER FUNCTION fn_get_icon_set_with_icons(uuid, uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_icon_set_with_icons(uuid, uuid) TO db_app;
