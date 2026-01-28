-- Migration: Fix duplicate users with same email but different firebase_uid
--
-- Problem: fn_create_user uses ON CONFLICT (firebase_uid) but has no unique constraint
-- on email. When a budget is shared with someone who hasn't logged in yet,
-- ensurePostgresUser creates a PG user via Firebase Auth's getUserByEmail. If that
-- Firebase UID differs from the one the user actually logs in with (different auth
-- provider, deleted/recreated account), a duplicate PG user is created for the same email.
--
-- Fix:
-- 1. Add unique constraint on LOWER(email)
-- 2. Update fn_create_user to handle ON CONFLICT on email
--
-- Note: Existing duplicate must be manually deleted before running this migration.

-- Step 1: Add unique constraint on email (case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users (LOWER(email));

-- Step 3: Update fn_create_user to handle email conflicts
-- When a user logs in with a new firebase_uid but same email, update the existing
-- record's firebase_uid rather than creating a duplicate.
CREATE OR REPLACE FUNCTION public.fn_create_user(
  p_firebase_uid text,
  p_email text,
  p_provider text,
  p_locale text,
  p_timezone text,
  p_email_preferences text,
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
  RETURNING id INTO v_user_id;

  RETURN QUERY SELECT v_user_id;
END;
$$;

COMMENT ON FUNCTION public.fn_create_user(
  p_firebase_uid text, p_email text, p_provider text, p_locale text,
  p_timezone text, p_email_preferences text, p_ai_preferences text,
  p_signup_country character, p_signup_ip_address inet, p_attested_us_resident boolean
) IS 'Create or update user on login. Uses atomic INSERT ... ON CONFLICT to prevent race conditions. Handles email-based deduplication when firebase_uid changes.';

-- Grant permissions
ALTER FUNCTION public.fn_create_user(text, text, text, text, text, text, text, character, inet, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_create_user(text, text, text, text, text, text, text, character, inet, boolean) TO db_app;
