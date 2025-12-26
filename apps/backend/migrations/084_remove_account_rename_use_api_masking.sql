-- Migration: 084_remove_account_rename_use_api_masking
-- Purpose: Remove database-level account renaming, use API-layer masking instead
--
-- Changes:
-- 1. Update fn_make_budget_public to NOT rename accounts (masking happens at API layer)
-- 2. Drop fn_rename_accounts_for_public (no longer needed)
--
-- Reason: Account names should be MASKED at API layer, not permanently renamed in database.
-- This preserves original data - if budget becomes private again, original names are restored.

-- ============================================================================
-- 1. Update fn_make_budget_public to remove the rename call
-- ============================================================================
-- Copy the function but remove PERFORM fn_rename_accounts_for_public(p_budget_id)

DROP FUNCTION IF EXISTS fn_make_budget_public(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_make_budget_public(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS TABLE(deleted_share_count INTEGER) AS $$
DECLARE
  v_is_owner BOOLEAN;
  v_current_access_type SMALLINT;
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

  -- Check current access type
  SELECT access_type, plaid_data_present
  INTO v_current_access_type, v_has_plaid_data
  FROM budgets
  WHERE id = p_budget_id;

  IF v_current_access_type = 3 THEN
    RAISE EXCEPTION 'Budget is already public';
  END IF;

  IF v_has_plaid_data THEN
    RAISE EXCEPTION 'Cannot make budget public: budget contains Plaid data which cannot be shared publicly due to legal restrictions';
  END IF;

  -- NOTE: Account name masking is now handled at the API layer, not in the database.
  -- This preserves original account names - they are masked when returned, not renamed.

  -- Delete all non-owner shares (legal requirement: public budgets cannot have direct shares)
  WITH deleted AS (
    DELETE FROM budget_access
    WHERE budget_id = p_budget_id
      AND permission != 'owner'
    RETURNING id
  )
  SELECT COUNT(*)::INTEGER INTO v_deleted_count FROM deleted;

  -- Update budget to public
  UPDATE budgets
  SET
    access_type = 3,
    is_public = TRUE,  -- Keep for backward compatibility during transition
    is_shared = FALSE,
    made_public_by_user_id = p_user_id,
    made_public_at = NOW(),
    updated_at = NOW()
  WHERE id = p_budget_id;

  RETURN QUERY SELECT v_deleted_count;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_make_budget_public(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_public(UUID, UUID) TO db_app;

-- ============================================================================
-- 2. Drop fn_rename_accounts_for_public (no longer needed)
-- ============================================================================
DROP FUNCTION IF EXISTS fn_rename_accounts_for_public(UUID);

-- ============================================================================
-- 3. Update comment on accounts.type column
-- ============================================================================
COMMENT ON COLUMN accounts.type IS
  'Account type: 1=checking, 2=savings. Used by API layer to generate masked names for public budgets.';
