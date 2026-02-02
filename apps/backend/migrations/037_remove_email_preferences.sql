-- Migration: Remove email preferences (now handled by external service)
--
-- This migration removes the email_preferences table and related functionality:
-- 1. Drop email_preferences table
-- 2. Update fn_create_user to remove p_email_preferences parameter
-- 3. Update fn_update_user to remove email preferences handling
-- 4. Update v_settings view to remove emlPref column

-- Step 1: Drop email_preferences table
DROP TABLE IF EXISTS public.email_preferences CASCADE;

-- Step 2: Recreate fn_create_user without p_email_preferences parameter
-- First drop the old function signature
DROP FUNCTION IF EXISTS public.fn_create_user(text, text, text, text, text, text, text, character, inet, boolean);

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
  p_timezone text, p_ai_preferences text,
  p_signup_country character, p_signup_ip_address inet, p_attested_us_resident boolean
) IS 'Create or update user on login. Uses atomic INSERT ... ON CONFLICT to prevent race conditions. Handles email-based deduplication when firebase_uid changes.';

ALTER FUNCTION public.fn_create_user(text, text, text, text, text, text, character, inet, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_create_user(text, text, text, text, text, text, character, inet, boolean) TO db_app;

-- Step 3: Recreate fn_update_user without email preferences handling
-- First drop the old function signature
DROP FUNCTION IF EXISTS public.fn_update_user(uuid, text, text, jsonb, jsonb, text);

CREATE OR REPLACE FUNCTION public.fn_update_user(
  p_user_id uuid,
  p_locale text DEFAULT NULL::text,
  p_timezone text DEFAULT NULL::text,
  p_ai_preferences jsonb DEFAULT NULL::jsonb,
  p_settings text DEFAULT NULL::text
) RETURNS void
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_ai_enabled BOOLEAN;
  v_reasoning_level TEXT;
  v_settings JSONB;
BEGIN
  -- Update user fields if provided
  IF p_locale IS NOT NULL THEN
    UPDATE users
    SET
      locale = COALESCE(p_locale, locale),
      updated_at = NOW()
    WHERE id = p_user_id;
  END IF;

  -- Extract ai settings from ai_preferences if provided (for backwards compatibility)
  IF p_ai_preferences IS NOT NULL THEN
    v_ai_enabled := COALESCE((p_ai_preferences->>'aiEnabled')::BOOLEAN, true);
    v_reasoning_level := COALESCE(p_ai_preferences->>'reasoningLevel', 'low');

    -- Update or insert user_settings with ai preferences
    INSERT INTO user_settings (user_id, ai_enabled, ai_reasoning_level)
    VALUES (p_user_id, v_ai_enabled, v_reasoning_level)
    ON CONFLICT (user_id) DO UPDATE SET
      ai_enabled = EXCLUDED.ai_enabled,
      ai_reasoning_level = EXCLUDED.ai_reasoning_level,
      updated_at = NOW();
  END IF;

  -- Update settings (partial updates supported)
  IF p_settings IS NOT NULL THEN
    -- Cast TEXT to JSONB
    v_settings := p_settings::JSONB;

    INSERT INTO user_settings (
      user_id, last_selected_budget_id, planner_header_type, max_events_per_day, timezone, ai_enabled, ai_reasoning_level, use_integrated_ai, dismiss_history_limit_warning, dont_ask_ai_offers, hide_offers
    ) VALUES (
      p_user_id,
      (v_settings->>'bgt')::UUID,
      (v_settings->>'plnHd')::INTEGER,
      (v_settings->>'maxEvtDay')::INTEGER,
      v_settings->>'tz',
      (v_settings->>'aiEnabled')::BOOLEAN,
      v_settings->>'aiReasoningLevel',
      (v_settings->>'useIntegratedAI')::BOOLEAN,
      (v_settings->>'dismissHistoryLimitWarning')::BOOLEAN,
      (v_settings->>'dontAskAiOffers')::BOOLEAN,
      (v_settings->>'hideOffers')::BOOLEAN
    )
    ON CONFLICT (user_id) DO UPDATE SET
      last_selected_budget_id = CASE WHEN v_settings ? 'bgt' THEN EXCLUDED.last_selected_budget_id ELSE user_settings.last_selected_budget_id END,
      planner_header_type = CASE WHEN v_settings ? 'plnHd' THEN EXCLUDED.planner_header_type ELSE user_settings.planner_header_type END,
      max_events_per_day = CASE WHEN v_settings ? 'maxEvtDay' THEN EXCLUDED.max_events_per_day ELSE user_settings.max_events_per_day END,
      timezone = CASE WHEN v_settings ? 'tz' THEN EXCLUDED.timezone ELSE user_settings.timezone END,
      ai_enabled = CASE WHEN v_settings ? 'aiEnabled' THEN EXCLUDED.ai_enabled ELSE user_settings.ai_enabled END,
      ai_reasoning_level = CASE WHEN v_settings ? 'aiReasoningLevel' THEN EXCLUDED.ai_reasoning_level ELSE user_settings.ai_reasoning_level END,
      use_integrated_ai = CASE WHEN v_settings ? 'useIntegratedAI' THEN EXCLUDED.use_integrated_ai ELSE user_settings.use_integrated_ai END,
      dismiss_history_limit_warning = CASE WHEN v_settings ? 'dismissHistoryLimitWarning' THEN EXCLUDED.dismiss_history_limit_warning ELSE user_settings.dismiss_history_limit_warning END,
      dont_ask_ai_offers = CASE WHEN v_settings ? 'dontAskAiOffers' THEN EXCLUDED.dont_ask_ai_offers ELSE user_settings.dont_ask_ai_offers END,
      hide_offers = CASE WHEN v_settings ? 'hideOffers' THEN EXCLUDED.hide_offers ELSE user_settings.hide_offers END,
      updated_at = NOW();
  END IF;
END;
$$;

COMMENT ON FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) IS 'Updates user profile, AI preferences, and general settings. Supports partial updates - only provided fields are updated.';

ALTER FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) TO db_app;

-- Step 4: Recreate v_settings view without emlPref column
DROP VIEW IF EXISTS public.v_settings;
CREATE VIEW public.v_settings AS
 SELECT us.user_id,
    us.user_id AS id,
    us.last_selected_budget_id AS bgt,
    us.planner_header_type AS "plnHd",
    us.max_events_per_day AS "maxEvtDay",
    us.timezone AS tz,
    us.ai_enabled AS "aiEnabled",
    us.ai_reasoning_level AS "aiReasoningLevel",
    us.use_integrated_ai AS "useIntegratedAI",
    us.dismiss_history_limit_warning AS "dismissHistoryLimitWarning",
    us.dont_ask_ai_offers AS "dontAskAiOffers",
    us.hide_offers AS "hideOffers"
   FROM public.user_settings us;

ALTER VIEW public.v_settings OWNER TO db_owner;
GRANT SELECT ON public.v_settings TO db_app;
