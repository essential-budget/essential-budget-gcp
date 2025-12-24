-- Migration: 078_plaid_data_present_and_public_sharing_restrictions
-- Purpose: Add plaid_data_present flag for legal compliance and restrict sharing for public budgets
--
-- Legal requirements:
-- 1. Public budgets cannot contain Plaid data
-- 2. Public budgets cannot have direct shares (only owners and public subscribers)
-- 3. When making a budget public, all non-owner shares must be revoked

-- ============================================================================
-- 1. Add plaid_data_present column to budgets table
-- ============================================================================
-- This flag indicates whether the budget contains any data imported from Plaid.
-- Budgets with Plaid data cannot be made public due to legal restrictions.
ALTER TABLE budgets
ADD COLUMN IF NOT EXISTS plaid_data_present BOOLEAN NOT NULL DEFAULT FALSE;

-- Index for efficient filtering of budgets with Plaid data
CREATE INDEX IF NOT EXISTS idx_budgets_plaid_data_present
ON budgets (plaid_data_present)
WHERE plaid_data_present = TRUE;

-- ============================================================================
-- 2. Update fn_make_budget_public to revoke non-owner shares and check Plaid data
-- ============================================================================
-- First, drop the existing function (if any)
DROP FUNCTION IF EXISTS fn_make_budget_public(UUID, UUID);

-- Create the function that enforces legal compliance when making a budget public
CREATE OR REPLACE FUNCTION fn_make_budget_public(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS TABLE(deleted_share_count INTEGER) AS $$
DECLARE
  v_is_owner BOOLEAN;
  v_is_already_public BOOLEAN;
  v_has_plaid_data BOOLEAN;
  v_deleted_count INTEGER;
BEGIN
  -- Verify user is an owner of this budget
  SELECT EXISTS(
    SELECT 1 FROM budget_access
    WHERE budget_id = p_budget_id
      AND shared_with_user_id = p_user_id
      AND permission = 'owner'
      AND accepted_at IS NOT NULL
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    RAISE EXCEPTION 'Only budget owners can make it public';
  END IF;

  -- Check if already public
  SELECT is_public INTO v_is_already_public
  FROM budgets
  WHERE id = p_budget_id;

  IF v_is_already_public THEN
    RAISE EXCEPTION 'Budget is already public';
  END IF;

  -- Check if budget contains Plaid data
  SELECT plaid_data_present INTO v_has_plaid_data
  FROM budgets
  WHERE id = p_budget_id;

  IF v_has_plaid_data THEN
    RAISE EXCEPTION 'Cannot make budget public: budget contains Plaid data which cannot be shared publicly due to legal restrictions';
  END IF;

  -- Delete all non-owner shares (legal requirement: public budgets cannot have direct shares)
  -- This includes both accepted shares and pending invitations
  WITH deleted AS (
    DELETE FROM budget_access
    WHERE budget_id = p_budget_id
      AND permission != 'owner'
    RETURNING id
  )
  SELECT COUNT(*)::INTEGER INTO v_deleted_count FROM deleted;

  -- Update budget to public and record who made it public
  UPDATE budgets
  SET
    is_public = TRUE,
    made_public_by_user_id = p_user_id,
    made_public_at = NOW(),
    -- Also disable the sharing toggle since public budgets can't have direct shares
    is_shared = FALSE,
    updated_at = NOW()
  WHERE id = p_budget_id;

  RETURN QUERY SELECT v_deleted_count;
END;
$$ LANGUAGE plpgsql;

-- Grant execute permission to the app role
GRANT EXECUTE ON FUNCTION fn_make_budget_public(UUID, UUID) TO db_app;

-- ============================================================================
-- 3. Create function to check if sharing is allowed for a budget
-- ============================================================================
-- This function is used by the sharing routes to validate that a budget can be shared
CREATE OR REPLACE FUNCTION fn_can_share_budget(
  p_budget_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
  v_is_public BOOLEAN;
BEGIN
  SELECT is_public INTO v_is_public
  FROM budgets
  WHERE id = p_budget_id;

  -- Public budgets cannot have direct shares
  IF v_is_public THEN
    RETURN FALSE;
  END IF;

  RETURN TRUE;
END;
$$ LANGUAGE plpgsql STABLE;

-- Grant execute permission to the app role
GRANT EXECUTE ON FUNCTION fn_can_share_budget(UUID) TO db_app;

-- ============================================================================
-- 4. Add comment explaining the legal constraints
-- ============================================================================
COMMENT ON COLUMN budgets.plaid_data_present IS
  'Flag indicating whether budget contains Plaid-imported data. Budgets with Plaid data cannot be made public due to legal restrictions.';
