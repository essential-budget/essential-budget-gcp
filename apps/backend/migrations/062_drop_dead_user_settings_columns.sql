-- Migration 062: Drop dead user_settings columns + supporting plumbing
--
-- Two columns on user_settings have been dead since the features that wrote
-- them were removed earlier on the user-docs-refactor branch:
--
--   - dismiss_history_limit_warning (BOOLEAN): originally backed the free-tier
--     "you've hit the history limit" modal's permanent-dismiss option. The
--     modal and the corresponding write paths were removed; the column has
--     no remaining callers in the TypeScript codebase. fn_update_user
--     (migration 037) and v_settings still surface the field, so they
--     need to be recreated without it.
--
--   - onboarding (JSONB): added in migration 005 to back the
--     OnboardingChecklist UI. The component was deleted in commit
--     873c4ac0 (Getting Started docs pass) -- it had zero JSX usages.
--     No code reads or writes the JSONB column today.
--
-- The Welcome modal flow stays untouched: it uses a different column
-- (user_settings.welcome_complete) which is still live.
--
-- Idempotent: uses IF EXISTS / DROP COLUMN IF EXISTS / DROP VIEW IF EXISTS
-- and CREATE OR REPLACE so the migration is safe to re-run.

-- Step 1: drop the v_settings view that selects the soon-to-be-dropped column.
DROP VIEW IF EXISTS public.v_settings;

-- Step 2: drop the dependent fn_update_user signature so we can recreate it
-- without dismissHistoryLimitWarning. The signature is the same shape as
-- migration 037, so we drop and recreate.
DROP FUNCTION IF EXISTS public.fn_update_user(uuid, text, text, jsonb, text);

-- Step 3: drop the dead columns from user_settings.
ALTER TABLE public.user_settings DROP COLUMN IF EXISTS dismiss_history_limit_warning;
ALTER TABLE public.user_settings DROP COLUMN IF EXISTS onboarding;

-- Step 4: recreate fn_update_user without dismissHistoryLimitWarning.
-- Matches migration 037 minus the dropped field. The column list and the
-- ON CONFLICT DO UPDATE clause are otherwise identical so the partial-update
-- semantics for every other field are unchanged.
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
  IF p_locale IS NOT NULL THEN
    UPDATE users
    SET
      locale = COALESCE(p_locale, locale),
      updated_at = NOW()
    WHERE id = p_user_id;
  END IF;

  IF p_ai_preferences IS NOT NULL THEN
    v_ai_enabled := COALESCE((p_ai_preferences->>'aiEnabled')::BOOLEAN, true);
    v_reasoning_level := COALESCE(p_ai_preferences->>'reasoningLevel', 'low');

    INSERT INTO user_settings (user_id, ai_enabled, ai_reasoning_level)
    VALUES (p_user_id, v_ai_enabled, v_reasoning_level)
    ON CONFLICT (user_id) DO UPDATE SET
      ai_enabled = EXCLUDED.ai_enabled,
      ai_reasoning_level = EXCLUDED.ai_reasoning_level,
      updated_at = NOW();
  END IF;

  IF p_settings IS NOT NULL THEN
    v_settings := p_settings::JSONB;

    INSERT INTO user_settings (
      user_id, last_selected_budget_id, planner_header_type, max_events_per_day, timezone, ai_enabled, ai_reasoning_level, use_integrated_ai, dont_ask_ai_offers, hide_offers
    ) VALUES (
      p_user_id,
      (v_settings->>'bgt')::UUID,
      (v_settings->>'plnHd')::INTEGER,
      (v_settings->>'maxEvtDay')::INTEGER,
      v_settings->>'tz',
      (v_settings->>'aiEnabled')::BOOLEAN,
      v_settings->>'aiReasoningLevel',
      (v_settings->>'useIntegratedAI')::BOOLEAN,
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
      dont_ask_ai_offers = CASE WHEN v_settings ? 'dontAskAiOffers' THEN EXCLUDED.dont_ask_ai_offers ELSE user_settings.dont_ask_ai_offers END,
      hide_offers = CASE WHEN v_settings ? 'hideOffers' THEN EXCLUDED.hide_offers ELSE user_settings.hide_offers END,
      updated_at = NOW();
  END IF;
END;
$$;

COMMENT ON FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) IS 'Updates user profile, AI preferences, and general settings. Supports partial updates - only provided fields are updated.';

ALTER FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) TO db_app;

-- Step 5: recreate v_settings view without dismissHistoryLimitWarning.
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
    us.dont_ask_ai_offers AS "dontAskAiOffers",
    us.hide_offers AS "hideOffers"
   FROM public.user_settings us;

ALTER VIEW public.v_settings OWNER TO db_owner;
GRANT SELECT ON public.v_settings TO db_app;
