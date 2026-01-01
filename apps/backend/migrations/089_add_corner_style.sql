-- Migration: Add corner_style setting for icon generation
-- This controls how potrace handles corners when converting PNG to SVG
-- Options: 'sharp' (angular), 'balanced' (default), 'smooth' (rounded)

-- =============================================================================
-- Add corner_style to icon_sets table (set-level default)
-- =============================================================================

ALTER TABLE icon_sets
ADD COLUMN IF NOT EXISTS corner_style VARCHAR(10) DEFAULT 'balanced' NOT NULL
  CHECK (corner_style IN ('sharp', 'balanced', 'smooth'));

COMMENT ON COLUMN icon_sets.corner_style IS
  'Corner style for generated icons: sharp (angular corners), balanced (potrace default), smooth (rounded curves)';

-- =============================================================================
-- Add corner_style to icon_set_items table (icon-level override)
-- =============================================================================

ALTER TABLE icon_set_items
ADD COLUMN IF NOT EXISTS corner_style VARCHAR(10) DEFAULT NULL
  CHECK (corner_style IS NULL OR corner_style IN ('sharp', 'balanced', 'smooth'));

COMMENT ON COLUMN icon_set_items.corner_style IS
  'Per-icon corner style override. NULL means use the icon set default.';

-- =============================================================================
-- Update fn_get_effective_icons to include corner_style
-- =============================================================================

DROP FUNCTION IF EXISTS fn_get_effective_icons(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_get_effective_icons(
  p_user_id UUID,
  p_icon_set_id UUID
)
RETURNS TABLE (
  key TEXT,
  name TEXT,
  description TEXT,
  svg TEXT,
  status TEXT,
  is_override BOOLEAN,
  is_addition BOOLEAN,
  base_icon_id UUID,
  override_id UUID,
  text_moderated_at TIMESTAMPTZ,
  moderated_at TIMESTAMPTZ,
  moderated_ai_prompt TEXT,
  moderated_name TEXT,
  moderated_description TEXT,
  creator_user_id UUID,
  creator_username TEXT,
  created_at TIMESTAMPTZ,
  category TEXT,
  tags TEXT[],
  expanded_description TEXT,
  corner_style TEXT
) AS $$
DECLARE
  v_set_corner_style TEXT;
BEGIN
  -- Get the icon set's default corner style
  SELECT s.corner_style INTO v_set_corner_style
  FROM icon_sets s WHERE s.id = p_icon_set_id;

  RETURN QUERY
  WITH base_icons AS (
    SELECT
      b.id,
      b.key,
      b.name,
      b.description::TEXT as description,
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
      b.corner_style
    FROM icon_set_items b
    WHERE b.icon_set_id = p_icon_set_id
  ),
  user_overrides AS (
    SELECT
      o.id,
      o.base_icon_id,
      o.key,
      o.name,
      o.description::TEXT as description,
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
    b.key,
    COALESCE(o.name, b.name) as name,
    COALESCE(o.description, b.description) as description,
    COALESCE(o.svg, b.svg) as svg,
    b.status,
    (o.id IS NOT NULL) as is_override,
    FALSE as is_addition,
    b.id as base_icon_id,
    o.id as override_id,
    COALESCE(o.text_moderated_at, b.text_moderated_at) as text_moderated_at,
    COALESCE(o.moderated_at, b.moderated_at) as moderated_at,
    COALESCE(o.moderated_ai_prompt, b.moderated_ai_prompt) as moderated_ai_prompt,
    NULL::TEXT as moderated_name,
    NULL::TEXT as moderated_description,
    b.creator_user_id,
    u.username as creator_username,
    COALESCE(o.created_at, b.created_at) as created_at,
    COALESCE(o.category, b.category) as category,
    COALESCE(o.tags, b.tags) as tags,
    b.expanded_description,
    COALESCE(b.corner_style::TEXT, v_set_corner_style) as corner_style
  FROM base_icons b
  LEFT JOIN user_overrides o ON o.base_icon_id = b.id
  LEFT JOIN users u ON u.id = b.creator_user_id
  WHERE COALESCE(o.is_hidden, FALSE) = FALSE

  UNION ALL

  -- User additions (use icon set default corner style)
  SELECT
    a.key,
    a.name,
    a.description::TEXT as description,
    a.svg,
    'generated' as status,
    FALSE as is_override,
    TRUE as is_addition,
    NULL::UUID as base_icon_id,
    a.id as override_id,
    a.text_moderated_at,
    a.moderated_at,
    a.moderated_ai_prompt,
    NULL::TEXT as moderated_name,
    NULL::TEXT as moderated_description,
    a.user_id as creator_user_id,
    u.username as creator_username,
    a.created_at,
    a.category,
    a.tags,
    NULL::TEXT as expanded_description,
    v_set_corner_style as corner_style
  FROM user_icon_overrides a
  JOIN users u ON u.id = a.user_id
  WHERE a.user_id = p_user_id
    AND a.icon_set_id = p_icon_set_id
    AND a.is_addition = TRUE
    AND a.is_hidden = FALSE

  ORDER BY name, key;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_effective_icons(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_effective_icons(UUID, UUID) TO db_app;
