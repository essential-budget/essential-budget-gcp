-- Migration: Remove remember_column_widths setting
-- This setting is no longer used - grid settings are now managed per-grid via local storage.

-- ============================================================================
-- 1. Drop and recreate v_settings view to remove the rmbColW field
-- (CREATE OR REPLACE cannot remove columns, so we must DROP first)
-- ============================================================================

DROP VIEW IF EXISTS v_settings;

CREATE VIEW v_settings AS
SELECT
  us.user_id AS user_id,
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

  -- Email preferences as nested object
  json_build_object(
    'optOut', ep.opt_out_all,
    'svcUpdates', ep.opt_out_service_updates,
    'features', ep.opt_out_features
  ) AS "emlPref"

FROM user_settings us
LEFT JOIN email_preferences ep ON us.user_id = ep.user_id;

ALTER VIEW v_settings OWNER TO db_owner;
GRANT SELECT ON v_settings TO db_app;

-- ============================================================================
-- 2. Update fn_update_user to remove handling of rmbColW field
-- ============================================================================

DROP FUNCTION IF EXISTS fn_update_user(UUID, TEXT, TEXT, JSONB, JSONB, TEXT);

CREATE OR REPLACE FUNCTION fn_update_user(
  p_user_id UUID,
  p_locale TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT NULL,
  p_email_preferences JSONB DEFAULT NULL,
  p_ai_preferences JSONB DEFAULT NULL,
  p_settings TEXT DEFAULT NULL
)
RETURNS void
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

  -- Update email preferences
  IF p_email_preferences IS NOT NULL THEN
    INSERT INTO email_preferences (
      user_id, opt_out_all, opt_out_service_updates, opt_out_features
    ) VALUES (
      p_user_id,
      COALESCE((p_email_preferences->>'optOut')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'svcUpdates')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'features')::BOOLEAN, false)
    )
    ON CONFLICT (user_id) DO UPDATE SET
      opt_out_all = EXCLUDED.opt_out_all,
      opt_out_service_updates = EXCLUDED.opt_out_service_updates,
      opt_out_features = EXCLUDED.opt_out_features,
      updated_at = NOW();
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
      user_id, last_selected_budget_id, planner_header_type, max_events_per_day, timezone, ai_enabled, ai_reasoning_level, use_integrated_ai, dismiss_history_limit_warning, dont_ask_ai_offers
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
      (v_settings->>'dontAskAiOffers')::BOOLEAN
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
      updated_at = NOW();
  END IF;
END;
$$;

ALTER FUNCTION fn_update_user(UUID, TEXT, TEXT, JSONB, JSONB, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_update_user(UUID, TEXT, TEXT, JSONB, JSONB, TEXT) TO db_app;

COMMENT ON FUNCTION fn_update_user IS
'Updates user profile, email preferences, AI preferences, and general settings.
Supports partial updates - only provided fields are updated.';

-- ============================================================================
-- 3. Drop the column from user_settings table
-- ============================================================================

ALTER TABLE user_settings DROP COLUMN IF EXISTS remember_column_widths;
