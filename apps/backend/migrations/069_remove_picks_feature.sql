-- Migration 069: Remove the Picks (Amazon Associates) feature
--
-- The Amazon Associates program participation ended, so the Picks tab and
-- all supporting infrastructure are being removed from the product.
--
-- Background:
--   - The affiliates / affiliate_analytics tables were already dropped in
--     migrations 026 and 028; the only live DB objects left are the two
--     Amazon catalog tables and two user_settings columns.
--   - amazon_products (migration 016) and amazon_categories (migration 017)
--     backed the Picks tab product/category recommendations.
--   - user_settings.dont_ask_ai_offers stored the AI offer-detection consent.
--   - user_settings.hide_offers backed the premium "Hide Picks Tab" toggle
--     (migrations 034 and 053).
--   - fn_update_user and v_settings (last recreated in migration 062)
--     surface both columns, so they are recreated here without them.
--
-- Idempotent: uses IF EXISTS / DROP COLUMN IF EXISTS / CREATE OR REPLACE
-- so the migration is safe to re-run.

-- Step 1: drop the Amazon catalog tables.
DROP TABLE IF EXISTS public.amazon_products CASCADE;
DROP TABLE IF EXISTS public.amazon_categories CASCADE;

-- Step 2: drop the v_settings view that selects the soon-to-be-dropped columns.
DROP VIEW IF EXISTS public.v_settings;

-- Step 3: drop the dependent fn_update_user signature so we can recreate it
-- without dontAskAiOffers / hideOffers. The signature is the same shape as
-- migration 062, so we drop and recreate.
DROP FUNCTION IF EXISTS public.fn_update_user(uuid, text, text, jsonb, text);

-- Step 4: drop the dead columns from user_settings.
ALTER TABLE public.user_settings DROP COLUMN IF EXISTS dont_ask_ai_offers;
ALTER TABLE public.user_settings DROP COLUMN IF EXISTS hide_offers;

-- Step 5: recreate fn_update_user without dontAskAiOffers / hideOffers.
-- Matches migration 062 minus the dropped fields. The column list and the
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
      user_id, last_selected_budget_id, planner_header_type, max_events_per_day, timezone, ai_enabled, ai_reasoning_level, use_integrated_ai
    ) VALUES (
      p_user_id,
      (v_settings->>'bgt')::UUID,
      (v_settings->>'plnHd')::INTEGER,
      (v_settings->>'maxEvtDay')::INTEGER,
      v_settings->>'tz',
      (v_settings->>'aiEnabled')::BOOLEAN,
      v_settings->>'aiReasoningLevel',
      (v_settings->>'useIntegratedAI')::BOOLEAN
    )
    ON CONFLICT (user_id) DO UPDATE SET
      last_selected_budget_id = CASE WHEN v_settings ? 'bgt' THEN EXCLUDED.last_selected_budget_id ELSE user_settings.last_selected_budget_id END,
      planner_header_type = CASE WHEN v_settings ? 'plnHd' THEN EXCLUDED.planner_header_type ELSE user_settings.planner_header_type END,
      max_events_per_day = CASE WHEN v_settings ? 'maxEvtDay' THEN EXCLUDED.max_events_per_day ELSE user_settings.max_events_per_day END,
      timezone = CASE WHEN v_settings ? 'tz' THEN EXCLUDED.timezone ELSE user_settings.timezone END,
      ai_enabled = CASE WHEN v_settings ? 'aiEnabled' THEN EXCLUDED.ai_enabled ELSE user_settings.ai_enabled END,
      ai_reasoning_level = CASE WHEN v_settings ? 'aiReasoningLevel' THEN EXCLUDED.ai_reasoning_level ELSE user_settings.ai_reasoning_level END,
      use_integrated_ai = CASE WHEN v_settings ? 'useIntegratedAI' THEN EXCLUDED.use_integrated_ai ELSE user_settings.use_integrated_ai END,
      updated_at = NOW();
  END IF;
END;
$$;

COMMENT ON FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) IS 'Updates user profile, AI preferences, and general settings. Supports partial updates - only provided fields are updated.';

ALTER FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) TO db_app;

-- Step 6: recreate v_settings view without dontAskAiOffers / hideOffers.
CREATE VIEW public.v_settings AS
 SELECT us.user_id,
    us.user_id AS id,
    us.last_selected_budget_id AS bgt,
    us.planner_header_type AS "plnHd",
    us.max_events_per_day AS "maxEvtDay",
    us.timezone AS tz,
    us.ai_enabled AS "aiEnabled",
    us.ai_reasoning_level AS "aiReasoningLevel",
    us.use_integrated_ai AS "useIntegratedAI"
   FROM public.user_settings us;

ALTER VIEW public.v_settings OWNER TO db_owner;
GRANT SELECT ON public.v_settings TO db_app;
