-- ============================================================================
-- Migration 082: Remove RAISE NOTICE from runtime triggers
-- ============================================================================
--
-- RAISE NOTICE adds unnecessary overhead to every trigger execution:
-- - Message formatting
-- - Network transmission to client
-- - Client-side processing
--
-- These were useful during development but hurt performance at scale.
-- Repositories handle Redis pub/sub for events - no need for DB notices.
-- ============================================================================

-- ============================================================================
-- 1. Update fn_trigger_enforce_history_retention (runs on EVERY history insert)
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_trigger_enforce_history_retention()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_user_id UUID;
BEGIN
  -- Get user_id from the budget that owns this history record
  -- Uses budget_access table to find the owner
  SELECT ba.shared_with_user_id INTO v_user_id
  FROM budget_access ba
  WHERE ba.budget_id = NEW.budget_id
    AND ba.permission = 'owner'
    AND ba.accepted_at IS NOT NULL
  LIMIT 1;

  -- If no owner found (shouldn't happen), skip enforcement
  IF v_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Enforce retention (result not needed - removed RAISE NOTICE)
  PERFORM fn_enforce_history_retention(v_user_id, NEW.budget_id);

  RETURN NEW;
END;
$$;

ALTER FUNCTION fn_trigger_enforce_history_retention() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_enforce_history_retention() TO db_app;

COMMENT ON FUNCTION fn_trigger_enforce_history_retention IS
  'Trigger function that enforces history retention after each insert based on budget owner premium status.';

-- ============================================================================
-- 2. Update fn_delete_budget_when_last_owner_removed (runs on owner removal)
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_delete_budget_when_last_owner_removed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- If an owner access was deleted, check if budget still has any owners
  IF OLD.permission = 'owner' THEN
    -- Check if any other owners exist for this budget
    IF NOT EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = OLD.budget_id
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
    ) THEN
      -- No more owners, delete the budget (cascades to all related data)
      DELETE FROM budgets WHERE id = OLD.budget_id;
      -- Removed: RAISE NOTICE 'Budget % deleted (no owners remaining)', OLD.budget_id;
    END IF;
  END IF;

  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_delete_budget_when_last_owner_removed() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_delete_budget_when_last_owner_removed() TO db_app;

COMMENT ON FUNCTION fn_delete_budget_when_last_owner_removed IS
  'Automatically delete a budget when the last owner is removed from budget_access';
