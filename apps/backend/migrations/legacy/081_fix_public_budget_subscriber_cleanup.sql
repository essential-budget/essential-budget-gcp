-- Migration: 081_fix_public_budget_subscriber_cleanup
-- Purpose: When a public budget becomes shared or private, remove records from
--          public_budget_users table and return affected user IDs for SSE notifications
--
-- Problem: Users who added a public budget to their list via the public link were not
--          being notified when the budget access level changed. The budget would remain
--          in their list until they refreshed the browser.
--
-- Solution: Update fn_make_budget_shared and fn_make_budget_private to:
--   1. Delete from public_budget_users when access level changes from public
--   2. Return the list of affected user IDs so the API can send SSE 'deleted' events

-- ============================================================================
-- 1. Update fn_make_budget_shared to handle public budget subscribers
-- ============================================================================
DROP FUNCTION IF EXISTS fn_make_budget_shared(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_make_budget_shared(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS TABLE(removed_subscriber_user_id UUID) AS $$
DECLARE
  v_is_owner BOOLEAN;
  v_current_access_type SMALLINT;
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

  -- Get current access type to check if we're transitioning from public
  SELECT access_type INTO v_current_access_type
  FROM budgets
  WHERE id = p_budget_id;

  -- If transitioning from public (access_type = 3), remove public budget subscribers
  IF v_current_access_type = 3 THEN
    -- Return the user IDs being removed (so API can send SSE notifications)
    RETURN QUERY
    DELETE FROM public_budget_users
    WHERE budget_id = p_budget_id
    RETURNING user_id;
  END IF;

  -- Update budget to shared
  UPDATE budgets
  SET
    access_type = 2,
    is_public = FALSE,  -- Keep for backward compatibility
    is_shared = TRUE,
    updated_at = NOW()
  WHERE id = p_budget_id;

  RETURN;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_make_budget_shared(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_shared(UUID, UUID) TO db_app;

COMMENT ON FUNCTION fn_make_budget_shared IS
  'Change budget access to Shared (direct user sharing). When transitioning from Public, removes public_budget_users records and returns affected user IDs for SSE notifications.';

-- ============================================================================
-- 2. Update fn_make_budget_private to handle public budget subscribers
-- ============================================================================
DROP FUNCTION IF EXISTS fn_make_budget_private(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_make_budget_private(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS TABLE(removed_subscriber_user_id UUID) AS $$
DECLARE
  v_is_owner BOOLEAN;
  v_current_access_type SMALLINT;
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

  -- Get current access type to check if we're transitioning from public
  SELECT access_type INTO v_current_access_type
  FROM budgets
  WHERE id = p_budget_id;

  -- If transitioning from public (access_type = 3), remove public budget subscribers
  IF v_current_access_type = 3 THEN
    -- Return the user IDs being removed (so API can send SSE notifications)
    RETURN QUERY
    DELETE FROM public_budget_users
    WHERE budget_id = p_budget_id
    RETURNING user_id;
  END IF;

  -- Update budget to private
  UPDATE budgets
  SET
    access_type = 1,
    is_public = FALSE,  -- Keep for backward compatibility
    is_shared = FALSE,
    updated_at = NOW()
  WHERE id = p_budget_id;

  RETURN;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_make_budget_private(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_private(UUID, UUID) TO db_app;

COMMENT ON FUNCTION fn_make_budget_private IS
  'Change budget access to Private (owner only). When transitioning from Public, removes public_budget_users records and returns affected user IDs for SSE notifications.';
