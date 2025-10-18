-- Migration: Add font_size to user_settings
-- Description: Adds font size accessibility preference to user settings

-- Add font_size column to user_settings table
ALTER TABLE user_settings
ADD COLUMN font_size DECIMAL(3, 2) DEFAULT 1.0 CHECK (font_size BETWEEN 0.85 AND 2.0);

COMMENT ON COLUMN user_settings.font_size IS 'Font size scale for accessibility (0.85-2.0, default 1.0)';

-- Drop and recreate v_settings view to include fontSize
-- Must drop first because PostgreSQL doesn't allow column order changes with CREATE OR REPLACE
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
  us.font_size AS "fontSize",

  -- Email preferences as nested object
  json_build_object(
    'optOut', ep.opt_out_all,
    'svcUpdates', ep.opt_out_service_updates,
    'features', ep.opt_out_features
  ) AS "emlPref"

FROM user_settings us
LEFT JOIN email_preferences ep ON us.user_id = ep.user_id;

-- Update fn_update_user function to handle fontSize
CREATE OR REPLACE FUNCTION fn_update_user(
  p_user_id UUID,
  p_display_name TEXT DEFAULT NULL,
  p_locale TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT NULL,
  p_email_preferences TEXT DEFAULT NULL,
  p_ai_preferences TEXT DEFAULT NULL,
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
  -- Update user fields if provided (note: timezone moved to user_settings)
  IF p_display_name IS NOT NULL OR p_locale IS NOT NULL THEN
    UPDATE users
    SET
      display_name = COALESCE(p_display_name, display_name),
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
      COALESCE((p_email_preferences::JSONB->>'optOut')::BOOLEAN, false),
      COALESCE((p_email_preferences::JSONB->>'svcUpdates')::BOOLEAN, false),
      COALESCE((p_email_preferences::JSONB->>'features')::BOOLEAN, false)
    )
    ON CONFLICT (user_id) DO UPDATE SET
      opt_out_all = EXCLUDED.opt_out_all,
      opt_out_service_updates = EXCLUDED.opt_out_service_updates,
      opt_out_features = EXCLUDED.opt_out_features,
      updated_at = NOW();
  END IF;

  -- Extract ai settings from ai_preferences if provided (for backwards compatibility)
  IF p_ai_preferences IS NOT NULL THEN
    v_ai_enabled := (p_ai_preferences::JSONB->>'aiEnabled')::BOOLEAN;
    v_reasoning_level := p_ai_preferences::JSONB->>'reasoningLevel';

    -- These values will be used in the user_settings upsert below
    -- Only if they are not already provided in p_settings
  END IF;

  -- Update settings (partial updates supported)
  IF p_settings IS NOT NULL THEN
    -- Cast TEXT to JSONB
    v_settings := p_settings::JSONB;

    INSERT INTO user_settings (
      user_id, last_selected_budget_id, planner_header_type, max_events_per_day, timezone, ai_enabled, ai_reasoning_level, use_integrated_ai, font_size
    ) VALUES (
      p_user_id,
      (v_settings->>'bgt')::UUID,
      (v_settings->>'plnHd')::INTEGER,
      (v_settings->>'maxEvtDay')::INTEGER,
      v_settings->>'tz',
      (v_settings->>'aiEnabled')::BOOLEAN,
      v_settings->>'aiReasoningLevel',
      (v_settings->>'useIntegratedAI')::BOOLEAN,
      (v_settings->>'fontSize')::DECIMAL
    )
    ON CONFLICT (user_id) DO UPDATE SET
      last_selected_budget_id = CASE WHEN v_settings ? 'bgt' THEN EXCLUDED.last_selected_budget_id ELSE user_settings.last_selected_budget_id END,
      planner_header_type = CASE WHEN v_settings ? 'plnHd' THEN EXCLUDED.planner_header_type ELSE user_settings.planner_header_type END,
      max_events_per_day = CASE WHEN v_settings ? 'maxEvtDay' THEN EXCLUDED.max_events_per_day ELSE user_settings.max_events_per_day END,
      timezone = CASE WHEN v_settings ? 'tz' THEN EXCLUDED.timezone ELSE user_settings.timezone END,
      ai_enabled = CASE WHEN v_settings ? 'aiEnabled' THEN EXCLUDED.ai_enabled ELSE user_settings.ai_enabled END,
      ai_reasoning_level = CASE WHEN v_settings ? 'aiReasoningLevel' THEN EXCLUDED.ai_reasoning_level ELSE user_settings.ai_reasoning_level END,
      use_integrated_ai = CASE WHEN v_settings ? 'useIntegratedAI' THEN EXCLUDED.use_integrated_ai ELSE user_settings.use_integrated_ai END,
      font_size = CASE WHEN v_settings ? 'fontSize' THEN EXCLUDED.font_size ELSE user_settings.font_size END,
      updated_at = NOW();
  END IF;
END;
$$;
