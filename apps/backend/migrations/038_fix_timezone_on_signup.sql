-- Migration: Fix timezone not being saved on user signup
-- Problem: fn_create_user receives timezone but never uses it
-- Solution: Create user_settings record with timezone when creating a new user

-- Recreate fn_create_user to also create user_settings with timezone
CREATE OR REPLACE FUNCTION public.fn_create_user(
  p_firebase_uid text,
  p_email text,
  p_provider text,
  p_locale text,
  p_timezone text,
  p_ai_preferences text,
  p_signup_country character DEFAULT 'US'::bpchar,
  p_signup_ip_address inet DEFAULT NULL::inet,
  p_attested_us_resident boolean DEFAULT true
) RETURNS TABLE(p_user_id uuid)
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_user_id UUID;
  v_existing_id UUID;
  v_is_new_user BOOLEAN := false;
BEGIN
  -- First, check if a user with this email already exists but with a different firebase_uid.
  -- This handles the case where ensurePostgresUser created a record via Firebase Auth
  -- getUserByEmail (which may return a different UID than the one the user actually logs in with).
  SELECT id INTO v_existing_id
  FROM users
  WHERE LOWER(email) = LOWER(p_email)
    AND firebase_uid != p_firebase_uid;

  IF v_existing_id IS NOT NULL THEN
    -- Update the existing record's firebase_uid to the new one
    UPDATE users SET
      firebase_uid = p_firebase_uid,
      last_login = NOW(),
      provider = COALESCE(p_provider, provider),
      updated_at = NOW()
    WHERE id = v_existing_id
    RETURNING id INTO v_user_id;

    RETURN QUERY SELECT v_user_id;
    RETURN;
  END IF;

  -- Standard upsert: INSERT or update existing user by firebase_uid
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
  RETURNING id, (xmax = 0) INTO v_user_id, v_is_new_user;
  -- xmax = 0 means this was an INSERT, not an UPDATE from ON CONFLICT

  -- If this is a new user, create their user_settings record with timezone
  IF v_is_new_user THEN
    INSERT INTO user_settings (user_id, timezone, created_at, updated_at)
    VALUES (v_user_id, COALESCE(p_timezone, 'UTC'), NOW(), NOW())
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  RETURN QUERY SELECT v_user_id;
END;
$$;

COMMENT ON FUNCTION public.fn_create_user(
  p_firebase_uid text, p_email text, p_provider text, p_locale text,
  p_timezone text, p_ai_preferences text,
  p_signup_country character, p_signup_ip_address inet, p_attested_us_resident boolean
) IS 'Create or update user on login. Creates user_settings with timezone for new users. Uses atomic INSERT ... ON CONFLICT to prevent race conditions. Handles email-based deduplication when firebase_uid changes.';

ALTER FUNCTION public.fn_create_user(text, text, text, text, text, text, character, inet, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_create_user(text, text, text, text, text, text, character, inet, boolean) TO db_app;
