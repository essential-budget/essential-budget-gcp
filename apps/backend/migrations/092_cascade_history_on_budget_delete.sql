-- ============================================================================
-- CASCADE PARTITIONED TABLES ON BUDGET DELETE
-- ============================================================================
-- Partitioned tables (history, item_event_changes, transactions) cannot have
-- FK constraints, so we need triggers to cascade delete when a budget is deleted.
--
-- Note: budget_access_audit_log is intentionally NOT cascade deleted - it's
-- a legal compliance table with 3-year retention that should preserve records
-- even after budgets are deleted.
-- ============================================================================

-- ============================================================================
-- 1. CASCADE DELETE HISTORY
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_cascade_delete_history_on_budget_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM history WHERE budget_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_history_on_budget_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_history_on_budget_delete() TO db_app;

COMMENT ON FUNCTION fn_cascade_delete_history_on_budget_delete IS
  'Cascade delete history records when a budget is deleted. Required because partitioned table cannot have FK constraint.';

DROP TRIGGER IF EXISTS trigger_cascade_delete_history_on_budget_delete ON budgets;
CREATE TRIGGER trigger_cascade_delete_history_on_budget_delete
  BEFORE DELETE ON budgets
  FOR EACH ROW
  EXECUTE FUNCTION fn_cascade_delete_history_on_budget_delete();

-- ============================================================================
-- 2. CASCADE DELETE ITEM_EVENT_CHANGES
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_cascade_delete_changes_on_budget_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM item_event_changes WHERE budget_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_changes_on_budget_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_changes_on_budget_delete() TO db_app;

COMMENT ON FUNCTION fn_cascade_delete_changes_on_budget_delete IS
  'Cascade delete item_event_changes when a budget is deleted. Required because partitioned table cannot have FK constraint.';

DROP TRIGGER IF EXISTS trigger_cascade_delete_changes_on_budget_delete ON budgets;
CREATE TRIGGER trigger_cascade_delete_changes_on_budget_delete
  BEFORE DELETE ON budgets
  FOR EACH ROW
  EXECUTE FUNCTION fn_cascade_delete_changes_on_budget_delete();

-- ============================================================================
-- 3. CASCADE DELETE TRANSACTIONS
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_cascade_delete_transactions_on_budget_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM transactions WHERE budget_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_transactions_on_budget_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_transactions_on_budget_delete() TO db_app;

COMMENT ON FUNCTION fn_cascade_delete_transactions_on_budget_delete IS
  'Cascade delete transactions when a budget is deleted. Required because partitioned table cannot have FK constraint.';

DROP TRIGGER IF EXISTS trigger_cascade_delete_transactions_on_budget_delete ON budgets;
CREATE TRIGGER trigger_cascade_delete_transactions_on_budget_delete
  BEFORE DELETE ON budgets
  FOR EACH ROW
  EXECUTE FUNCTION fn_cascade_delete_transactions_on_budget_delete();

-- ============================================================================
-- SUMMARY
-- ============================================================================
-- When a budget is deleted, these triggers run BEFORE DELETE to clean up:
--   1. history (partitioned by budget_id)
--   2. item_event_changes (partitioned by in_history, then budget_id)
--   3. transactions (partitioned by in_history, then budget_id)
--
-- Tables with regular FK CASCADE (no trigger needed):
--   - accounts, categories, items, schedules, etc.
--
-- Tables intentionally NOT cascade deleted:
--   - budget_access_audit_log (legal compliance, 3-year retention)
-- ============================================================================
