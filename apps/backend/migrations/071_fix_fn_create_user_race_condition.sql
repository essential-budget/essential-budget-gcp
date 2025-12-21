-- Migration 071: Fix fn_create_user Race Condition
--
-- Problem: When multiple backend instances receive concurrent requests for a new user,
-- all can pass the "SELECT id INTO v_existing_user_id" check before any INSERT completes,
-- causing "duplicate key value violates unique constraint" errors.
--
-- Solution: Use INSERT ... ON CONFLICT for true atomic upsert behavior.

DROP FUNCTION IF EXISTS fn_create_user(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, CHAR, INET, BOOLEAN);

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
BEGIN
  -- Atomic upsert: INSERT or return existing user ID
  -- This eliminates the race condition between SELECT and INSERT
  INSERT INTO users (
    id, firebase_uid, email, provider, locale,
    signup_country, signup_ip_address, attested_us_resident,
    last_login, created_at, updated_at
  )
  VALUES (
    gen_random_uuid(), p_firebase_uid, p_email, p_provider, p_locale,
    p_signup_country, p_signup_ip_address, p_attested_us_resident,
    NOW(), NOW(), NOW()
  )
  ON CONFLICT (firebase_uid) DO UPDATE SET
    last_login = NOW(),
    provider = COALESCE(p_provider, users.provider),
    updated_at = NOW()
  RETURNING id INTO v_user_id;

  RETURN QUERY SELECT v_user_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_create_user(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, CHAR, INET, BOOLEAN) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_create_user(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, CHAR, INET, BOOLEAN) TO db_app;

COMMENT ON FUNCTION fn_create_user IS
  'Create or update user on login. Uses atomic INSERT ... ON CONFLICT to prevent race conditions.';
