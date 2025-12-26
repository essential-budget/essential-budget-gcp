-- Migration: 083_account_type_public_restrictions
-- Purpose: Add account type column and implement legal restrictions for public budgets
--
-- Changes:
-- 1. Add account type column (1=checking, 2=savings) as SMALLINT for efficiency
-- 2. Create function to rename accounts to generic names when budget becomes public
-- 3. Update fn_make_budget_public to call the rename function
-- 4. Account names become read-only for public budgets (enforced in application layer)

-- ============================================================================
-- 1. Add account type column
-- ============================================================================
-- Using SMALLINT for efficiency: 1=checking, 2=savings
ALTER TABLE accounts
ADD COLUMN IF NOT EXISTS type SMALLINT NOT NULL DEFAULT 1;

-- Add constraint for valid type values
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_accounts_type'
  ) THEN
    ALTER TABLE accounts
    ADD CONSTRAINT chk_accounts_type CHECK (type IN (1, 2));
  END IF;
END $$;

-- Index for filtering by type
CREATE INDEX IF NOT EXISTS idx_accounts_type ON accounts (type);

-- ============================================================================
-- 2. Create function to rename accounts for public budgets
-- ============================================================================
-- When a budget is made public, account names must be replaced with generic names
-- based on their type to protect user privacy (no bank names visible)
--
-- Logic:
-- - If only one account of a type exists: "Checking" or "Savings"
-- - If multiple accounts of same type: "Checking 1", "Checking 2", etc.
-- - Accounts are numbered by their sort_order
--
-- Type values: 1=checking, 2=savings

CREATE OR REPLACE FUNCTION fn_rename_accounts_for_public(p_budget_id UUID)
RETURNS void AS $$
DECLARE
  v_account RECORD;
  v_type_count INTEGER;
  v_counter INTEGER;
  v_current_type SMALLINT := 0;
  v_type_name TEXT;
BEGIN
  -- Process accounts grouped by type, ordered by sort_order
  v_counter := 0;

  FOR v_account IN
    SELECT
      id,
      type,
      sort_order
    FROM accounts
    WHERE budget_id = p_budget_id
    ORDER BY type, sort_order
  LOOP
    -- Reset counter when type changes
    IF v_account.type != v_current_type THEN
      v_current_type := v_account.type;
      v_counter := 1;

      -- Count how many accounts of this type exist
      SELECT COUNT(*) INTO v_type_count
      FROM accounts
      WHERE budget_id = p_budget_id AND type = v_account.type;
    ELSE
      v_counter := v_counter + 1;
    END IF;

    -- Map type integer to display name
    v_type_name := CASE v_account.type
      WHEN 1 THEN 'Checking'
      WHEN 2 THEN 'Savings'
      ELSE 'Account'
    END;

    -- Update the account name
    UPDATE accounts
    SET
      name = CASE
        WHEN v_type_count = 1 THEN v_type_name
        ELSE v_type_name || ' ' || v_counter
      END,
      updated_at = NOW()
    WHERE id = v_account.id;
  END LOOP;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_rename_accounts_for_public(UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_rename_accounts_for_public(UUID) TO db_app;

-- ============================================================================
-- 3. Update fn_make_budget_public to rename accounts
-- ============================================================================
-- Copy the existing function logic and add the call to fn_rename_accounts_for_public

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

  -- Rename accounts to generic names BEFORE making public
  -- This ensures no bank names are exposed
  PERFORM fn_rename_accounts_for_public(p_budget_id);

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
-- 4. Add comments explaining the legal restrictions
-- ============================================================================
COMMENT ON COLUMN accounts.type IS
  'Account type: 1=checking, 2=savings. Used to generate generic names when budget is made public.';

COMMENT ON FUNCTION fn_rename_accounts_for_public(UUID) IS
  'Renames all accounts in a budget to generic type-based names for privacy when making a budget public. Legal requirement: no bank names can be exposed in public budgets.';

-- ============================================================================
-- 5. Update v_accounts view to include typ field
-- ============================================================================
-- The view must include the type field for consistency, even though
-- the repository queries the accounts table directly

DROP VIEW IF EXISTS v_accounts;

CREATE VIEW v_accounts AS
SELECT
  a.id AS id,
  a.budget_id AS bgt,
  a.name AS nm,
  a.description AS des,
  a.balance AS bal,
  a.icon_name AS icn,
  a.sort_order AS sort,
  CASE a.type
    WHEN 1 THEN 'checking'
    WHEN 2 THEN 'savings'
    ELSE 'checking'
  END AS typ
FROM accounts a;

DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    EXECUTE 'ALTER VIEW v_accounts OWNER TO db_owner';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    EXECUTE 'GRANT SELECT ON v_accounts TO db_app';
  END IF;
END $$;
