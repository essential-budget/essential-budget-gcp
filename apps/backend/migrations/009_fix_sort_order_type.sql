-- Migration: Fix fn_update_budget to accept NUMERIC sort_order
-- The sort_order column is NUMERIC(15, 8) but the function parameter was INTEGER
-- This caused errors when trying to update with decimal values like 101.5

CREATE OR REPLACE FUNCTION fn_update_budget(
  p_user_id UUID,
  p_budget_id UUID,
  p_name TEXT DEFAULT NULL,
  p_currency TEXT DEFAULT NULL,
  p_sort_order NUMERIC(15, 8) DEFAULT NULL,  -- Changed from INTEGER to NUMERIC(15, 8)
  p_is_ai_generated BOOLEAN DEFAULT NULL,
  p_is_integrated_ai BOOLEAN DEFAULT NULL,
  p_share_details_visible_to_all BOOLEAN DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  -- Verify user owns the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Update budget (only updates fields that are provided)
  UPDATE budgets
  SET
    name = COALESCE(p_name, name),
    currency = COALESCE(p_currency, currency),
    sort_order = COALESCE(p_sort_order, sort_order),
    is_ai_generated = COALESCE(p_is_ai_generated, is_ai_generated),
    is_integrated_ai = COALESCE(p_is_integrated_ai, is_integrated_ai),
    share_details_visible_to_all = COALESCE(p_share_details_visible_to_all, share_details_visible_to_all),
    updated_at = NOW()
  WHERE id = p_budget_id;
END;
$$;
