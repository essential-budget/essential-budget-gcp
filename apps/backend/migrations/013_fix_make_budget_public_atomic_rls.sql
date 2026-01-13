-- Migration: Fix fn_make_budget_public to use atomic RLS pattern
--
-- Security fix: The previous implementation used check-then-act pattern which
-- could leak information and had potential TOCTOU vulnerabilities.
-- This version embeds permission checks directly in mutation WHERE clauses.

-- Drop existing function
DROP FUNCTION IF EXISTS fn_make_budget_public(UUID, UUID);

-- Create function with atomic RLS pattern
CREATE OR REPLACE FUNCTION fn_make_budget_public(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS TABLE(deleted_share_count INTEGER) AS $$
DECLARE
  v_current_access_type SMALLINT;
  v_has_plaid_data BOOLEAN;
  v_share_count INTEGER;
  v_deleted_count INTEGER;
  v_updated_count INTEGER;
BEGIN
  -- Check budget state with ownership verification in single query
  -- This prevents information leakage about budgets user doesn't own
  SELECT b.access_type, b.plaid_data_present
  INTO v_current_access_type, v_has_plaid_data
  FROM budgets b
  INNER JOIN budget_access ba ON ba.budget_id = b.id
  WHERE b.id = p_budget_id
    AND ba.shared_with_user_id = p_user_id
    AND ba.permission = 'owner'
    AND ba.accepted_at IS NOT NULL;

  -- If no row returned, user is not owner (or budget doesn't exist)
  IF v_current_access_type IS NULL THEN
    RAISE EXCEPTION 'Only budget owners can make it public';
  END IF;

  IF v_current_access_type = 3 THEN
    RAISE EXCEPTION 'Budget is already public';
  END IF;

  IF v_has_plaid_data THEN
    RAISE EXCEPTION 'Cannot make budget public: budget contains Plaid data which cannot be shared publicly due to legal restrictions';
  END IF;

  -- Check total access count (legal requirement: only single-owner budgets can be made public)
  -- Multiple owners or any shared users block public conversion because:
  -- 1. Data entered by shared users could be published without their consent
  -- 2. Co-owners should agree before making budget public
  SELECT COUNT(*)::INTEGER INTO v_share_count
  FROM budget_access ba
  INNER JOIN budget_access owner_ba ON owner_ba.budget_id = ba.budget_id
  WHERE ba.budget_id = p_budget_id
    AND owner_ba.shared_with_user_id = p_user_id
    AND owner_ba.permission = 'owner'
    AND owner_ba.accepted_at IS NOT NULL;

  IF v_share_count > 1 THEN
    RAISE EXCEPTION 'Shared budgets cannot be made public.';
  END IF;

  -- Atomic RLS: Delete non-owner shares with ownership check embedded in WHERE
  -- (Should be 0 due to check above, but defense in depth)
  WITH deleted AS (
    DELETE FROM budget_access ba
    WHERE ba.budget_id = p_budget_id
      AND ba.permission != 'owner'
      AND EXISTS (
        SELECT 1 FROM budget_access owner_ba
        WHERE owner_ba.budget_id = p_budget_id
          AND owner_ba.shared_with_user_id = p_user_id
          AND owner_ba.permission = 'owner'
          AND owner_ba.accepted_at IS NOT NULL
      )
    RETURNING ba.id
  )
  SELECT COUNT(*)::INTEGER INTO v_deleted_count FROM deleted;

  -- Atomic RLS: Update budget with ownership check embedded in WHERE
  -- Note: Only set access_type - is_public/is_shared columns removed in migration 015
  WITH updated AS (
    UPDATE budgets b
    SET
      access_type = 3,
      made_public_by_user_id = p_user_id,
      made_public_at = NOW(),
      updated_at = NOW()
    WHERE b.id = p_budget_id
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = p_budget_id
          AND ba.shared_with_user_id = p_user_id
          AND ba.permission = 'owner'
          AND ba.accepted_at IS NOT NULL
      )
    RETURNING b.id
  )
  SELECT COUNT(*)::INTEGER INTO v_updated_count FROM updated;

  -- Verify update succeeded (defense in depth)
  IF v_updated_count = 0 THEN
    RAISE EXCEPTION 'Failed to update budget - permission denied';
  END IF;

  RETURN QUERY SELECT v_deleted_count;
END;
$$ LANGUAGE plpgsql;

-- Set ownership and permissions
ALTER FUNCTION fn_make_budget_public(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_public(UUID, UUID) TO db_app;
