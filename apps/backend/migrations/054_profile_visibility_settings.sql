-- Migration 054: Profile Visibility Settings
--
-- Adds granular visibility controls for profile pages:
-- - budgets_visible: Show/hide public budgets on profile
-- - themes_visible: Show/hide themes on profile
-- - icon_sets_visible: Show/hide icon sets on profile

-- ============================================================================
-- 1. Add new columns to users table
-- ============================================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS budgets_visible BOOLEAN DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS themes_visible BOOLEAN DEFAULT true;
ALTER TABLE users ADD COLUMN IF NOT EXISTS icon_sets_visible BOOLEAN DEFAULT true;

COMMENT ON COLUMN users.budgets_visible IS
  'Whether public budgets are visible on the user profile page (true = visible)';
COMMENT ON COLUMN users.themes_visible IS
  'Whether themes are visible on the user profile page (true = visible)';
COMMENT ON COLUMN users.icon_sets_visible IS
  'Whether icon sets are visible on the user profile page (true = visible)';

-- ============================================================================
-- 2. Update v_users view to include new visibility fields
-- ============================================================================

DROP VIEW IF EXISTS v_users;

CREATE VIEW v_users AS
SELECT
  u.id,
  u.firebase_uid,
  u.email AS eml,
  u.display_name AS nm,
  u.username AS un,
  u.bio,
  u.avatar_url AS avatar,
  u.photo_url,
  u.provider AS prv,
  u.locale AS loc,
  u.profile_visible AS vis,
  u.budgets_visible AS "visBudgets",
  u.themes_visible AS "visThemes",
  u.icon_sets_visible AS "visIconSets",
  u.last_login AS "in",
  u.created_at AS up,
  u.signup_country,
  u.signup_ip_address,
  u.attested_us_resident,
  u.ugc_consent_accepted_at
FROM users u;

ALTER VIEW v_users OWNER TO db_owner;
GRANT SELECT ON v_users TO db_app;

COMMENT ON VIEW v_users IS
  'User view with field mappings for API responses.';

-- ============================================================================
-- 3. Update fn_update_user_profile to support new visibility fields
-- ============================================================================

DROP FUNCTION IF EXISTS fn_update_user_profile(UUID, TEXT, TEXT, BOOLEAN);

CREATE OR REPLACE FUNCTION fn_update_user_profile(
  p_user_id UUID,
  p_username TEXT DEFAULT NULL,
  p_profile_visible BOOLEAN DEFAULT NULL,
  p_budgets_visible BOOLEAN DEFAULT NULL,
  p_themes_visible BOOLEAN DEFAULT NULL,
  p_icon_sets_visible BOOLEAN DEFAULT NULL
)
RETURNS void AS $$
BEGIN
  UPDATE users
  SET
    username = COALESCE(p_username, username),
    profile_visible = COALESCE(p_profile_visible, profile_visible),
    budgets_visible = COALESCE(p_budgets_visible, budgets_visible),
    themes_visible = COALESCE(p_themes_visible, themes_visible),
    icon_sets_visible = COALESCE(p_icon_sets_visible, icon_sets_visible),
    updated_at = NOW()
  WHERE id = p_user_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_update_user_profile(UUID, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_update_user_profile(UUID, TEXT, BOOLEAN, BOOLEAN, BOOLEAN, BOOLEAN) TO db_app;

COMMENT ON FUNCTION fn_update_user_profile IS
  'Update user profile fields (username, visibility settings). Pass NULL to keep existing value.';
