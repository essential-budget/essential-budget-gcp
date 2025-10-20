-- Migration: Remove budgets.sort_order column
-- Now that each user has their own sort order in user_budget_sort table,
-- the sort_order column on budgets table is no longer needed

-- Drop views that depend on budgets.sort_order
DROP VIEW IF EXISTS v_user_accessible_budgets CASCADE;
DROP VIEW IF EXISTS v_budgets CASCADE;

-- Drop the sort_order column from budgets table
ALTER TABLE budgets DROP COLUMN IF EXISTS sort_order;

-- Update fn_update_budget to remove sort_order parameter
-- This function is now simpler since sort order is managed separately
CREATE OR REPLACE FUNCTION fn_update_budget(
  p_user_id UUID,
  p_budget_id UUID,
  p_name TEXT DEFAULT NULL,
  p_currency TEXT DEFAULT NULL,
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
    is_ai_generated = COALESCE(p_is_ai_generated, is_ai_generated),
    is_integrated_ai = COALESCE(p_is_integrated_ai, is_integrated_ai),
    share_details_visible_to_all = COALESCE(p_share_details_visible_to_all, share_details_visible_to_all),
    updated_at = NOW()
  WHERE id = p_budget_id;
END;
$$;

-- Create function to update user's budget sort order
-- This does NOT require budget edit permission - it's a user preference
CREATE OR REPLACE FUNCTION fn_update_user_budget_sort(
  p_user_id UUID,
  p_budget_id UUID,
  p_sort_order NUMERIC(15, 8)
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  -- Verify user has access to the budget (view permission is sufficient)
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'view') THEN
    RAISE EXCEPTION 'User does not have access to this budget';
  END IF;

  -- Insert or update the user's sort preference
  INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
  VALUES (p_user_id, p_budget_id, p_sort_order)
  ON CONFLICT (user_id, budget_id)
  DO UPDATE SET
    sort_order = p_sort_order,
    updated_at = NOW();
END;
$$;
