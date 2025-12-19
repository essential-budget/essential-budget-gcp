-- Migration 064: Remove User Profile Fields
--
-- Removes display_name, photo_url, avatar_url, and bio from users table.
-- The app will only store the user's email address from Google OAuth.
--
-- Fields being removed:
--   - display_name: Name from Google OAuth
--   - photo_url: Photo URL from Google OAuth
--   - avatar_url: Custom uploaded avatar
--   - bio: User biography (unused)

-- ============================================================================
-- 1. Drop the avatar-related function first
-- ============================================================================

DROP FUNCTION IF EXISTS fn_update_user_avatar(UUID, TEXT);

-- ============================================================================
-- 2. Update fn_create_user to remove display_name and photo_url parameters
-- ============================================================================

-- Drop the old function with all its parameters (including display_name and photo_url)
DROP FUNCTION IF EXISTS fn_create_user(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, CHAR, INET, BOOLEAN);

-- Recreate without display_name and photo_url parameters
CREATE OR REPLACE FUNCTION fn_create_user(
  p_firebase_uid TEXT,
  p_email TEXT,
  p_provider TEXT,
  p_locale TEXT,
  p_timezone TEXT,
  p_email_preferences TEXT,
  p_ai_preferences TEXT,
  p_signup_country CHAR(2) DEFAULT 'US',
  p_signup_ip_address INET DEFAULT NULL,
  p_attested_us_resident BOOLEAN DEFAULT true
)
RETURNS TABLE(p_user_id UUID) AS $$
DECLARE
  v_user_id UUID;
  v_existing_user_id UUID;
BEGIN
  -- Check if user already exists with this firebase_uid
  SELECT id INTO v_existing_user_id
  FROM users
  WHERE firebase_uid = p_firebase_uid;

  -- If user exists, return their ID (idempotent behavior)
  IF v_existing_user_id IS NOT NULL THEN
    -- Update last login
    UPDATE users
    SET
      last_login = NOW(),
      provider = COALESCE(p_provider, provider),
      updated_at = NOW()
    WHERE id = v_existing_user_id;

    RETURN QUERY SELECT v_existing_user_id;
    RETURN;
  END IF;

  -- Generate new user ID
  v_user_id := gen_random_uuid();

  -- Insert user with geo-blocking fields (no display_name or photo_url)
  INSERT INTO users (
    id, firebase_uid, email, provider, locale,
    signup_country, signup_ip_address, attested_us_resident,
    last_login, created_at, updated_at
  )
  VALUES (
    v_user_id, p_firebase_uid, p_email, p_provider, p_locale,
    p_signup_country, p_signup_ip_address, p_attested_us_resident,
    NOW(), NOW(), NOW()
  );

  RETURN QUERY SELECT v_user_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_create_user(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, CHAR, INET, BOOLEAN) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_create_user(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, CHAR, INET, BOOLEAN) TO db_app;

COMMENT ON FUNCTION fn_create_user IS
  'Create or update user on login. Returns the user ID. Removed display_name and photo_url in migration 064.';

-- ============================================================================
-- 3. Update fn_update_user_login to remove display_name parameter
-- ============================================================================

DROP FUNCTION IF EXISTS fn_update_user_login(UUID, TEXT, TEXT);

CREATE OR REPLACE FUNCTION fn_update_user_login(
  p_user_id UUID,
  p_provider TEXT DEFAULT NULL
)
RETURNS void AS $$
BEGIN
  UPDATE users
  SET
    last_login = NOW(),
    provider = COALESCE(p_provider, provider),
    updated_at = NOW()
  WHERE id = p_user_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_update_user_login(UUID, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_update_user_login(UUID, TEXT) TO db_app;

COMMENT ON FUNCTION fn_update_user_login IS
  'Update user on login. Updates last_login and provider.';

-- ============================================================================
-- 3b. Update fn_update_user to remove display_name parameter
-- ============================================================================

DROP FUNCTION IF EXISTS fn_update_user(UUID, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT);

CREATE OR REPLACE FUNCTION fn_update_user(
  p_user_id UUID,
  p_locale TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT NULL,
  p_email_preferences JSONB DEFAULT NULL,
  p_ai_preferences JSONB DEFAULT NULL,
  p_settings TEXT DEFAULT NULL
)
RETURNS void AS $$
BEGIN
  UPDATE users
  SET
    locale = COALESCE(p_locale, locale),
    updated_at = NOW()
  WHERE id = p_user_id;

  -- Update settings if provided
  IF p_settings IS NOT NULL THEN
    INSERT INTO settings (user_id, data)
    VALUES (p_user_id, p_settings::jsonb)
    ON CONFLICT (user_id) DO UPDATE
    SET data = settings.data || p_settings::jsonb;
  END IF;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_update_user(UUID, TEXT, TEXT, JSONB, JSONB, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_update_user(UUID, TEXT, TEXT, JSONB, JSONB, TEXT) TO db_app;

COMMENT ON FUNCTION fn_update_user IS
  'Update user fields and settings.';

-- ============================================================================
-- 4. Update fn_get_public_profile to not return avatar or display_name
-- ============================================================================

DROP FUNCTION IF EXISTS fn_get_public_profile(TEXT);

CREATE OR REPLACE FUNCTION fn_get_public_profile(
  p_username TEXT
)
RETURNS TABLE (
  user_id UUID,
  username TEXT
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    u.id as user_id,
    u.username
  FROM users u
  WHERE
    LOWER(u.username) = LOWER(p_username)
    AND u.profile_visible = true;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_public_profile(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_public_profile(TEXT) TO db_app;

COMMENT ON FUNCTION fn_get_public_profile IS
  'Get public profile by username. Returns user_id, username, and bio.';

-- ============================================================================
-- 5. Update v_users view to remove avatar and display_name fields
-- ============================================================================

DROP VIEW IF EXISTS v_users;

CREATE VIEW v_users AS
SELECT
  u.id,
  u.firebase_uid,
  u.email AS eml,
  u.username AS un,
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
-- 6. Update v_budget_access view to use email instead of display_name
-- ============================================================================

DROP VIEW IF EXISTS v_budget_access;

CREATE VIEW v_budget_access AS
SELECT
  ba.id,
  ba.budget_id,
  ba.shared_by_user_id,
  ba.shared_with_email,
  ba.shared_with_user_id,
  ba.permission,
  ba.accepted_at,
  ba.expires_at,
  ba.created_at,
  b.name AS budget_name,
  u.email AS shared_by_email
FROM budget_access ba
JOIN budgets b ON b.id = ba.budget_id
LEFT JOIN users u ON u.id = ba.shared_by_user_id;

ALTER VIEW v_budget_access OWNER TO db_owner;
GRANT SELECT ON v_budget_access TO db_app;

COMMENT ON VIEW v_budget_access IS
  'Budget access/sharing view for pending and accepted shares.';

-- ============================================================================
-- 7. Drop the columns from users table
-- ============================================================================

ALTER TABLE users DROP COLUMN IF EXISTS display_name;
ALTER TABLE users DROP COLUMN IF EXISTS photo_url;
ALTER TABLE users DROP COLUMN IF EXISTS avatar_url;
ALTER TABLE users DROP COLUMN IF EXISTS bio;
