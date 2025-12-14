-- Migration: Replace creator_username with creator_user_id
--
-- Changes creator_username (TEXT) to creator_user_id (UUID FK to users)
-- This normalizes the data - usernames are fetched via JOIN to users table
-- Benefits: If user changes username, attribution updates everywhere

-- =====================================================
-- Add creator_user_id column
-- =====================================================

ALTER TABLE icon_set_items ADD COLUMN IF NOT EXISTS creator_user_id UUID REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_icon_set_items_creator_user_id ON icon_set_items(creator_user_id);

COMMENT ON COLUMN icon_set_items.creator_user_id IS
  'User who created this icon. For extended sets, icons may have different creators. FK to users.';

-- =====================================================
-- Migrate existing data (lookup user_id from username)
-- =====================================================

UPDATE icon_set_items i
SET creator_user_id = u.id
FROM users u
WHERE i.creator_username IS NOT NULL
  AND LOWER(u.username) = LOWER(i.creator_username)
  AND i.creator_user_id IS NULL;

-- =====================================================
-- Drop creator_username column
-- =====================================================

ALTER TABLE icon_set_items DROP COLUMN IF EXISTS creator_username;

-- =====================================================
-- Update fn_get_effective_icons to return creator_user_id and join for username
-- =====================================================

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
  created_at TIMESTAMPTZ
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
      b.created_at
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
      o.created_at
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
    COALESCE(o.created_at, b.created_at) as created_at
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
    a.created_at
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

-- =====================================================
-- Update fn_publish_icon_set to use creator_user_id
-- =====================================================

CREATE OR REPLACE FUNCTION fn_publish_icon_set(
  p_user_id UUID,
  p_icon_set_id UUID,
  p_new_name TEXT
) RETURNS UUID AS $$
DECLARE
  v_new_set_id UUID;
  v_unmoderated_count INTEGER;
  v_user_username TEXT;
BEGIN
  -- Get the publishing user's username (required for attribution)
  SELECT username INTO v_user_username
  FROM users
  WHERE id = p_user_id;

  IF v_user_username IS NULL THEN
    RAISE EXCEPTION 'Username required to publish icon sets';
  END IF;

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
  -- Preserve original creator_user_id or use publisher's user_id for additions
  INSERT INTO icon_set_items (
    icon_set_id, key, name, description, svg, status,
    text_moderated_at, moderated_at, moderated_ai_prompt,
    creator_user_id, created_at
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
    moderated_ai_prompt,
    COALESCE(creator_user_id, p_user_id),
    created_at
  FROM fn_get_effective_icons(p_user_id, p_icon_set_id)
  WHERE svg IS NOT NULL
    AND moderated_ai_prompt IS NOT NULL
    AND moderated_at IS NOT NULL;

  RETURN v_new_set_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_publish_icon_set(UUID, UUID, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_publish_icon_set(UUID, UUID, TEXT) TO db_app;
