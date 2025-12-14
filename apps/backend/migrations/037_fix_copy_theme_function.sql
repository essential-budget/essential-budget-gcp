-- Migration: 037_fix_copy_theme_function
-- Description: Fix fn_copy_theme function to remove reference to dropped theme_backgrounds table
-- The theme_backgrounds table was removed in migration 026, but migration 029 accidentally
-- re-added the reference when recreating fn_copy_theme.

-- ============================================
-- Fix fn_copy_theme function
-- ============================================

DROP FUNCTION IF EXISTS fn_copy_theme(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_copy_theme(
  p_user_id UUID,
  p_theme_id UUID
) RETURNS UUID AS $$
DECLARE
  v_new_theme_id UUID;
  v_source_theme user_themes%ROWTYPE;
BEGIN
  SELECT * INTO v_source_theme
  FROM user_themes WHERE id = p_theme_id AND is_public = TRUE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Theme not found or not public';
  END IF;

  -- Create copy (no icon_set_id - themes are independent of icon sets)
  INSERT INTO user_themes (
    user_id, name, description, theme_data,
    prompts, is_ai_generated, copied_from_id
  )
  VALUES (
    p_user_id,
    v_source_theme.name || ' (Copy)',
    v_source_theme.description,
    v_source_theme.theme_data,
    v_source_theme.prompts,
    v_source_theme.is_ai_generated,
    p_theme_id
  )
  RETURNING id INTO v_new_theme_id;

  -- Increment copy count on source
  UPDATE user_themes SET copy_count = copy_count + 1 WHERE id = p_theme_id;

  RETURN v_new_theme_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_copy_theme(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_copy_theme(UUID, UUID) TO db_app;
