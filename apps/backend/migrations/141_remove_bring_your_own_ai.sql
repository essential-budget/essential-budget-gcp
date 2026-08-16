-- Migration 141: remove the Bring Your Own AI columns.
--
-- Bring Your Own AI (BYOAI) was the free copy-a-prompt / paste-a-response
-- alternative to the built-in AI. It has been removed from the product: free
-- users have the manual features, Premium users have the built-in AI, and
-- there is no longer a mode to choose. Two columns existed only to record
-- that choice:
--
--   user_settings.use_integrated_ai  the user's mode preference (the toggle)
--   budgets.is_integrated_ai         whether an AI-created budget came from
--                                    the built-in path (`int` on the wire)
--
-- The budgets column never carried real signal: the repository INSERT
-- hardcodes it to false, and the AI creation path's `int: true` was dropped
-- before it reached the database. Both go, along with every object that
-- names them.
--
-- ORDER MATTERS. `CREATE OR REPLACE VIEW` cannot remove a column, so the three
-- views are dropped and recreated (v_user_accessible_budgets selects FROM
-- v_budgets, so it drops first and is recreated last). fn_update_budget loses
-- a parameter, which changes its signature, so the old signature is dropped
-- before the new one is created. fn_update_user keeps its signature and is
-- replaced in place. Only then are the columns dropped, when nothing depends
-- on them any more.
--
-- Provenance of the definitions rewritten here: v_budgets and
-- v_user_accessible_budgets from migration 015, v_settings from 123,
-- fn_update_user from 069, fn_update_budget from 040. Each is reproduced
-- verbatim minus the removed column or parameter.
--
-- Idempotent: DROP ... IF EXISTS, CREATE OR REPLACE FUNCTION, DROP COLUMN IF
-- EXISTS. Every recreated object is owned by db_owner and granted to db_app.

-- ============================================================================
-- Step 1: budget views (015 minus `int`)
-- ============================================================================

DROP VIEW IF EXISTS public.v_user_accessible_budgets;
DROP VIEW IF EXISTS public.v_budgets;

CREATE VIEW public.v_budgets AS
SELECT
  id,
  name AS nm,
  currency AS cur,
  is_ai_generated AS ai,
  access_type AS acc
FROM public.budgets b;

ALTER VIEW public.v_budgets OWNER TO db_owner;
GRANT SELECT ON public.v_budgets TO db_app;

COMMENT ON VIEW public.v_budgets IS 'Budget view with field mappings. Uses access_type (1=Private, 2=Shared, 3=Public). NOTE: user_id removed - use budget_access to determine ownership.';

CREATE VIEW public.v_user_accessible_budgets AS
SELECT
  b.id,
  b.nm,
  b.cur,
  b.ai,
  ba.shared_with_user_id AS viewer_user_id,
  'owner'::text AS access_type,
  'owner'::text AS permission
FROM public.v_budgets b
JOIN public.budget_access ba ON b.id = ba.budget_id
WHERE ba.permission = 'owner'::text
  AND ba.accepted_at IS NOT NULL

UNION ALL

SELECT
  b.id,
  b.nm,
  b.cur,
  b.ai,
  ba.shared_with_user_id AS viewer_user_id,
  'shared'::text AS access_type,
  ba.permission
FROM public.v_budgets b
JOIN public.budget_access ba ON b.id = ba.budget_id
WHERE ba.permission = ANY (ARRAY['edit'::text, 'view'::text])
  AND ba.accepted_at IS NOT NULL
  AND (ba.expires_at IS NULL OR ba.expires_at > now());

ALTER VIEW public.v_user_accessible_budgets OWNER TO db_owner;
GRANT SELECT ON public.v_user_accessible_budgets TO db_app;

COMMENT ON VIEW public.v_user_accessible_budgets IS 'All budgets accessible to users (owned or shared). NOTE: Ownership determined solely by budget_access.';

-- ============================================================================
-- Step 2: v_settings (123 minus "useIntegratedAI")
-- ============================================================================
-- loadSettings does SELECT * on this view (repository-types.ts), so dropping
-- a column here needs no repository change.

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
    COALESCE(us.welcome_complete, false) AS "welcomeComplete"
   FROM public.user_settings us;

ALTER VIEW public.v_settings OWNER TO db_owner;
GRANT SELECT ON public.v_settings TO db_app;

-- ============================================================================
-- Step 3: fn_update_user (069 minus use_integrated_ai)
-- ============================================================================
-- Same signature, so CREATE OR REPLACE is valid. The settings JSON is
-- validated by SettingsSchema before it gets here; a stale `useIntegratedAI`
-- key from an older client is stripped there and never reaches this function.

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
      user_id, last_selected_budget_id, planner_header_type, max_events_per_day, timezone, ai_enabled, ai_reasoning_level
    ) VALUES (
      p_user_id,
      (v_settings->>'bgt')::UUID,
      (v_settings->>'plnHd')::INTEGER,
      (v_settings->>'maxEvtDay')::INTEGER,
      v_settings->>'tz',
      (v_settings->>'aiEnabled')::BOOLEAN,
      v_settings->>'aiReasoningLevel'
    )
    ON CONFLICT (user_id) DO UPDATE SET
      last_selected_budget_id = CASE WHEN v_settings ? 'bgt' THEN EXCLUDED.last_selected_budget_id ELSE user_settings.last_selected_budget_id END,
      planner_header_type = CASE WHEN v_settings ? 'plnHd' THEN EXCLUDED.planner_header_type ELSE user_settings.planner_header_type END,
      max_events_per_day = CASE WHEN v_settings ? 'maxEvtDay' THEN EXCLUDED.max_events_per_day ELSE user_settings.max_events_per_day END,
      timezone = CASE WHEN v_settings ? 'tz' THEN EXCLUDED.timezone ELSE user_settings.timezone END,
      ai_enabled = CASE WHEN v_settings ? 'aiEnabled' THEN EXCLUDED.ai_enabled ELSE user_settings.ai_enabled END,
      ai_reasoning_level = CASE WHEN v_settings ? 'aiReasoningLevel' THEN EXCLUDED.ai_reasoning_level ELSE user_settings.ai_reasoning_level END,
      updated_at = NOW();
  END IF;
END;
$$;

COMMENT ON FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) IS 'Updates user profile, AI preferences, and general settings. Supports partial updates - only provided fields are updated.';

ALTER FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_update_user(uuid, text, text, jsonb, text) TO db_app;

-- ============================================================================
-- Step 4: fn_update_budget (040 minus p_is_integrated_ai)
-- ============================================================================
-- A dropped parameter is a new signature: drop the 7-argument function first.
-- The updated_at rule from 040 is kept as is: the fn_increment_version
-- trigger (039) owns updated_at, so a no-op COALESCE update must not bump
-- the version.

DROP FUNCTION IF EXISTS public.fn_update_budget(uuid, uuid, text, text, boolean, boolean, boolean);

CREATE OR REPLACE FUNCTION public.fn_update_budget(
  p_user_id uuid,
  p_budget_id uuid,
  p_name text DEFAULT NULL::text,
  p_currency text DEFAULT NULL::text,
  p_is_ai_generated boolean DEFAULT NULL::boolean,
  p_share_details_visible_to_all boolean DEFAULT NULL::boolean
) RETURNS void
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Verify user is the budget owner (only owners can edit budget settings)
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'owner') THEN
    RAISE EXCEPTION 'Only budget owners can edit budget settings';
  END IF;

  -- Update budget (only updates fields that are provided)
  -- Note: updated_at is handled by the fn_increment_version trigger (migration 039).
  -- Do NOT set updated_at here: it would cause the trigger to always detect a change
  -- even when all COALESCE values resolve to existing values (no-op update).
  UPDATE budgets
  SET
    name = COALESCE(p_name, name),
    currency = COALESCE(p_currency, currency),
    is_ai_generated = COALESCE(p_is_ai_generated, is_ai_generated),
    share_details_visible_to_all = COALESCE(p_share_details_visible_to_all, share_details_visible_to_all)
  WHERE id = p_budget_id;
END;
$$;

ALTER FUNCTION public.fn_update_budget(uuid, uuid, text, text, boolean, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_update_budget(uuid, uuid, text, text, boolean, boolean) TO db_app;

-- ============================================================================
-- Step 5: drop the columns, now that nothing names them
-- ============================================================================

ALTER TABLE public.user_settings DROP COLUMN IF EXISTS use_integrated_ai;
ALTER TABLE public.budgets DROP COLUMN IF EXISTS is_integrated_ai;
