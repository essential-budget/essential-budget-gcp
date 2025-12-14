-- Migration: Remove source and sort_order from icon tables + Add download tracking
-- Author: Claude Code
-- Date: 2025-12-13
--
-- Rationale:
-- - All icons are AI-generated, so source column is redundant
-- - Icons are sorted alphabetically by name in the grid (column header sorting)
--   so sort_order is unnecessary
-- - Add download_count to track icon set downloads

-- =====================================================
-- Add download_count to icon_sets
-- =====================================================

ALTER TABLE icon_sets ADD COLUMN IF NOT EXISTS download_count INTEGER DEFAULT 0;

-- =====================================================
-- Drop old covering indexes that include these columns
-- =====================================================

DROP INDEX IF EXISTS idx_icon_set_items_covering;
DROP INDEX IF EXISTS idx_user_overrides_covering;

-- =====================================================
-- Remove columns from icon_set_items
-- =====================================================

ALTER TABLE icon_set_items DROP COLUMN IF EXISTS source;
ALTER TABLE icon_set_items DROP COLUMN IF EXISTS sort_order;

-- =====================================================
-- Remove columns from user_icon_overrides
-- =====================================================

ALTER TABLE user_icon_overrides DROP COLUMN IF EXISTS source;
ALTER TABLE user_icon_overrides DROP COLUMN IF EXISTS sort_order;

-- =====================================================
-- Create new covering indexes without removed columns
-- =====================================================

-- Covering index for icon_set_items
CREATE INDEX idx_icon_set_items_covering ON icon_set_items(icon_set_id)
  INCLUDE (key, name, description, status);

-- Covering index for user_icon_overrides
CREATE INDEX idx_user_overrides_covering ON user_icon_overrides(user_id, icon_set_id, is_addition, is_hidden)
  INCLUDE (base_icon_id, key, name, description, svg);

-- =====================================================
-- Update fn_get_effective_icons to remove source/sort_order
-- =====================================================

-- Must DROP first because return type is changing (removing source/sort_order columns)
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
  moderated_description TEXT
) AS $$
BEGIN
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
      b.moderated_ai_prompt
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
      o.moderated_ai_prompt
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
    NULL::TEXT as moderated_description
  FROM base_icons b
  LEFT JOIN user_overrides o ON o.base_icon_id = b.id
  WHERE COALESCE(o.is_hidden, FALSE) = FALSE

  UNION ALL

  -- User additions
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
    NULL::TEXT as moderated_description
  FROM user_icon_overrides a
  WHERE a.user_id = p_user_id
    AND a.icon_set_id = p_icon_set_id
    AND a.is_addition = TRUE
    AND a.is_hidden = FALSE

  ORDER BY name, key;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_effective_icons(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_effective_icons(UUID, UUID) TO db_app;

-- =====================================================
-- Update fn_publish_icon_set to remove source references
-- =====================================================

CREATE OR REPLACE FUNCTION fn_publish_icon_set(
  p_user_id UUID,
  p_icon_set_id UUID,
  p_new_name TEXT
) RETURNS UUID AS $$
DECLARE
  v_new_set_id UUID;
  v_unmoderated_count INTEGER;
BEGIN
  -- Check for icons without moderation (all icons are AI-generated)
  SELECT COUNT(*) INTO v_unmoderated_count
  FROM fn_get_effective_icons(p_user_id, p_icon_set_id)
  WHERE svg IS NOT NULL
    AND (moderated_ai_prompt IS NULL OR moderated_at IS NULL);

  IF v_unmoderated_count > 0 THEN
    RAISE EXCEPTION 'Cannot publish: % icon(s) have not been moderated', v_unmoderated_count;
  END IF;

  -- Create new icon set marked as public
  INSERT INTO icon_sets (creator_id, name, parent_set_id, is_public)
  SELECT p_user_id, p_new_name, p_icon_set_id, TRUE
  FROM icon_sets WHERE id = p_icon_set_id
  RETURNING id INTO v_new_set_id;

  -- Copy effective icons using current name/description (which were moderated)
  INSERT INTO icon_set_items (
    icon_set_id, key, name, description, svg, status,
    text_moderated_at, moderated_at, moderated_ai_prompt
  )
  SELECT
    v_new_set_id,
    key,
    name,
    description,
    svg,
    status,
    text_moderated_at,
    moderated_at,
    moderated_ai_prompt
  FROM fn_get_effective_icons(p_user_id, p_icon_set_id)
  WHERE svg IS NOT NULL
    AND moderated_ai_prompt IS NOT NULL
    AND moderated_at IS NOT NULL;

  RETURN v_new_set_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_publish_icon_set(UUID, UUID, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_publish_icon_set(UUID, UUID, TEXT) TO db_app;
