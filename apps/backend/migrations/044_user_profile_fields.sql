-- Migration: Add bio and avatar_url to users table for public profiles
--
-- Adds:
--   - bio: User's public bio/description (max 500 chars)
--   - avatar_url: Custom uploaded avatar URL (separate from Firebase photo_url)
--
-- Updates v_users view to include username, bio, and avatar

-- ============================================================================
-- 1. Add new columns to users table
-- ============================================================================

-- Add bio field for user description
ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT;

-- Add constraint for bio length (500 chars max)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_bio_length'
  ) THEN
    ALTER TABLE users ADD CONSTRAINT chk_users_bio_length
      CHECK (bio IS NULL OR char_length(bio) <= 500);
  END IF;
END $$;

COMMENT ON COLUMN users.bio IS 'User''s public bio/description. Max 500 characters.';

-- Add avatar_url for custom uploaded avatar (separate from Firebase photo_url)
ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT;

COMMENT ON COLUMN users.avatar_url IS 'Custom uploaded avatar URL. Takes precedence over Firebase photo_url.';

-- ============================================================================
-- 2. Update v_users view to include username, bio, and avatar
-- ============================================================================

-- Drop and recreate view (needed because we may not own the existing view)
DROP VIEW IF EXISTS v_users;

CREATE VIEW v_users AS
SELECT
  u.id AS id,
  u.firebase_uid AS firebase_uid,
  u.email AS eml,
  u.display_name AS nm,
  u.username AS un,           -- public username
  u.bio AS bio,               -- public bio
  u.avatar_url AS avatar,     -- custom avatar URL
  u.photo_url AS photo_url,   -- Firebase photo URL (fallback)
  u.provider AS prv,
  u.locale AS loc,
  u.last_login AS "in",
  u.created_at AS up,
  u.signup_country AS signup_country,
  u.signup_ip_address AS signup_ip_address,
  u.attested_us_resident AS attested_us_resident
FROM users u;

ALTER VIEW v_users OWNER TO db_owner;
GRANT SELECT ON v_users TO db_app;

-- ============================================================================
-- 3. Create function to update user profile (username, bio)
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_update_user_profile(
  p_user_id UUID,
  p_username TEXT DEFAULT NULL,
  p_bio TEXT DEFAULT NULL
)
RETURNS void AS $$
BEGIN
  -- Validate bio length
  IF p_bio IS NOT NULL AND char_length(p_bio) > 500 THEN
    RAISE EXCEPTION 'Bio must be 500 characters or less';
  END IF;

  -- Update user profile
  UPDATE users
  SET
    username = COALESCE(p_username, username),
    bio = CASE
      WHEN p_bio IS NOT NULL THEN p_bio
      ELSE bio
    END,
    updated_at = NOW()
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found';
  END IF;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_update_user_profile(UUID, TEXT, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_update_user_profile(UUID, TEXT, TEXT) TO db_app;

COMMENT ON FUNCTION fn_update_user_profile IS
  'Update user profile fields (username, bio). Pass NULL to keep existing value.';

-- ============================================================================
-- 4. Create function to update avatar URL
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_update_user_avatar(
  p_user_id UUID,
  p_avatar_url TEXT
)
RETURNS void AS $$
BEGIN
  UPDATE users
  SET
    avatar_url = p_avatar_url,
    updated_at = NOW()
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found';
  END IF;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_update_user_avatar(UUID, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_update_user_avatar(UUID, TEXT) TO db_app;

COMMENT ON FUNCTION fn_update_user_avatar IS
  'Update user avatar URL. Pass NULL to remove custom avatar.';

-- ============================================================================
-- 5. Create function to get user profile by username
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_get_public_profile(
  p_username TEXT
)
RETURNS TABLE (
  id UUID,
  username TEXT,
  bio TEXT,
  avatar_url TEXT,
  display_name TEXT,
  created_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    u.id,
    u.username,
    u.bio,
    COALESCE(u.avatar_url, u.photo_url) as avatar_url,
    u.display_name,
    u.created_at
  FROM users u
  WHERE LOWER(u.username) = LOWER(p_username);
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_public_profile(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_public_profile(TEXT) TO db_app;

COMMENT ON FUNCTION fn_get_public_profile IS
  'Get public profile by username. Returns avatar_url with fallback to photo_url.';
