-- Migration: 080_budget_access_type
-- Purpose: Replace is_shared and is_public boolean columns with a single access_type column
--
-- Access Type Values:
-- 1 = Private (only owner can access)
-- 2 = Shared (specific users with permissions)
-- 3 = Public (anyone with the link can view)
--
-- This change:
-- 1. Eliminates sync issues between two boolean flags
-- 2. Enforces mutually exclusive access levels at the database level
-- 3. Simplifies the data model

-- ============================================================================
-- 1. Add access_type column
-- ============================================================================
ALTER TABLE budgets
ADD COLUMN IF NOT EXISTS access_type SMALLINT NOT NULL DEFAULT 1;

-- Add constraint to ensure valid values
ALTER TABLE budgets
ADD CONSTRAINT chk_budgets_access_type CHECK (access_type IN (1, 2, 3));

-- ============================================================================
-- 2. Migrate existing data
-- ============================================================================
-- Map existing is_public/is_shared to access_type:
-- - is_public = true → access_type = 3 (Public)
-- - is_shared = true (and not public) → access_type = 2 (Shared)
-- - both false → access_type = 1 (Private)
UPDATE budgets
SET access_type = CASE
  WHEN is_public = TRUE THEN 3
  WHEN is_shared = TRUE THEN 2
  ELSE 1
END;

-- ============================================================================
-- 3. Add index for access_type queries
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_budgets_access_type ON budgets (access_type);

-- Partial indexes for common queries
CREATE INDEX IF NOT EXISTS idx_budgets_public ON budgets (id) WHERE access_type = 3;
CREATE INDEX IF NOT EXISTS idx_budgets_shared ON budgets (id) WHERE access_type = 2;

-- ============================================================================
-- 4. Update fn_make_budget_public
-- ============================================================================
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
-- 5. Create fn_make_budget_private
-- ============================================================================
DROP FUNCTION IF EXISTS fn_make_budget_private(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_make_budget_private(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS VOID AS $$
DECLARE
  v_is_owner BOOLEAN;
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
    RAISE EXCEPTION 'Only budget owners can change access level';
  END IF;

  -- Update budget to private
  UPDATE budgets
  SET
    access_type = 1,
    is_public = FALSE,  -- Keep for backward compatibility
    is_shared = FALSE,
    updated_at = NOW()
  WHERE id = p_budget_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_make_budget_private(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_private(UUID, UUID) TO db_app;

-- ============================================================================
-- 6. Create fn_make_budget_shared
-- ============================================================================
DROP FUNCTION IF EXISTS fn_make_budget_shared(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_make_budget_shared(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS VOID AS $$
DECLARE
  v_is_owner BOOLEAN;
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
    RAISE EXCEPTION 'Only budget owners can change access level';
  END IF;

  -- Update budget to shared
  UPDATE budgets
  SET
    access_type = 2,
    is_public = FALSE,  -- Keep for backward compatibility
    is_shared = TRUE,
    updated_at = NOW()
  WHERE id = p_budget_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_make_budget_shared(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_shared(UUID, UUID) TO db_app;

-- ============================================================================
-- 7. Update fn_can_share_budget to use access_type
-- ============================================================================
DROP FUNCTION IF EXISTS fn_can_share_budget(UUID);

CREATE OR REPLACE FUNCTION fn_can_share_budget(
  p_budget_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
  v_access_type SMALLINT;
BEGIN
  SELECT access_type INTO v_access_type
  FROM budgets
  WHERE id = p_budget_id;

  -- Only shared budgets (access_type = 2) can have direct shares
  -- Public budgets use the subscriber model instead
  RETURN v_access_type = 2;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_can_share_budget(UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_can_share_budget(UUID) TO db_app;

-- ============================================================================
-- 8. Add comment explaining the access_type column
-- ============================================================================
COMMENT ON COLUMN budgets.access_type IS
  'Budget access level: 1 = Private (owner only), 2 = Shared (specific users), 3 = Public (anyone with link)';

-- ============================================================================
-- 9. Create trigger to keep is_shared/is_public in sync during transition
-- ============================================================================
-- This ensures backward compatibility until all code is updated

CREATE OR REPLACE FUNCTION fn_sync_access_type_flags()
RETURNS TRIGGER AS $$
BEGIN
  -- Sync the boolean flags based on access_type
  IF NEW.access_type IS DISTINCT FROM OLD.access_type THEN
    NEW.is_shared := (NEW.access_type = 2);
    NEW.is_public := (NEW.access_type = 3);
  END IF;

  -- Also handle updates to boolean flags (backward compat)
  IF NEW.is_public IS DISTINCT FROM OLD.is_public OR
     NEW.is_shared IS DISTINCT FROM OLD.is_shared THEN
    IF NEW.is_public = TRUE THEN
      NEW.access_type := 3;
    ELSIF NEW.is_shared = TRUE THEN
      NEW.access_type := 2;
    ELSE
      NEW.access_type := 1;
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_sync_access_type_flags() OWNER TO db_owner;

DROP TRIGGER IF EXISTS trg_sync_access_type_flags ON budgets;
CREATE TRIGGER trg_sync_access_type_flags
  BEFORE UPDATE ON budgets
  FOR EACH ROW
  EXECUTE FUNCTION fn_sync_access_type_flags();
