-- Migration: Remove redundant updated_at = NOW() from fn_update_budget
-- Purpose: The version increment trigger (fn_increment_version from migration 039)
-- already sets updated_at = NOW() on every UPDATE. Having it in fn_update_budget
-- causes the trigger to always detect a change (even for no-op COALESCE updates),
-- resulting in unnecessary version bumps and false 409 conflicts.

CREATE OR REPLACE FUNCTION public.fn_update_budget(
  p_user_id uuid,
  p_budget_id uuid,
  p_name text DEFAULT NULL::text,
  p_currency text DEFAULT NULL::text,
  p_is_ai_generated boolean DEFAULT NULL::boolean,
  p_is_integrated_ai boolean DEFAULT NULL::boolean,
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
  -- Do NOT set updated_at here — it would cause the trigger to always detect a change
  -- even when all COALESCE values resolve to existing values (no-op update).
  UPDATE budgets
  SET
    name = COALESCE(p_name, name),
    currency = COALESCE(p_currency, currency),
    is_ai_generated = COALESCE(p_is_ai_generated, is_ai_generated),
    is_integrated_ai = COALESCE(p_is_integrated_ai, is_integrated_ai),
    share_details_visible_to_all = COALESCE(p_share_details_visible_to_all, share_details_visible_to_all)
  WHERE id = p_budget_id;
END;
$$;

ALTER FUNCTION public.fn_update_budget(uuid, uuid, text, text, boolean, boolean, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_update_budget(uuid, uuid, text, text, boolean, boolean, boolean) TO db_app;
