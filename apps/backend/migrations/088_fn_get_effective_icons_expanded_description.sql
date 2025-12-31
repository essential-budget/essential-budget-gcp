-- Migration 088: Add expanded_description to fn_get_effective_icons
--
-- The expanded_description column was added to icon_set_items in migration 087,
-- but fn_get_effective_icons wasn't updated to return it.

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
  expanded_description TEXT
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
      b.moderated_ai_prompt,
      b.creator_user_id,
      b.created_at,
      b.category,
      b.tags,
      b.expanded_description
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
    b.expanded_description
  FROM base_icons b
  LEFT JOIN user_overrides o ON o.base_icon_id = b.id
  LEFT JOIN users u ON u.id = b.creator_user_id
  WHERE COALESCE(o.is_hidden, FALSE) = FALSE

  UNION ALL

  -- User additions (user_id comes from user_icon_overrides)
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
    NULL::TEXT as expanded_description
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
