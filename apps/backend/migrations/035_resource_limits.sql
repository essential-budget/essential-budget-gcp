-- Migration 035: Resource limits
-- Adds budget creation logging and resource count limit functions

-- ============================================================================
-- Table: budget_creation_log
-- Tracks budget creates and deletes per user for monthly limit enforcement
-- ============================================================================

CREATE TABLE IF NOT EXISTS budget_creation_log (
  id uuid DEFAULT uuid_generate_v4() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action text NOT NULL CHECK (action IN ('create', 'delete')),
  created_at timestamptz DEFAULT now() NOT NULL
);

ALTER TABLE budget_creation_log OWNER TO db_owner;
GRANT SELECT, INSERT, DELETE ON budget_creation_log TO db_app;
CREATE INDEX IF NOT EXISTS idx_budget_creation_log_user_created
  ON budget_creation_log(user_id, created_at);

-- ============================================================================
-- Function: fn_check_budget_creation_limit
-- Returns whether a user can create another budget this calendar month
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_check_budget_creation_limit(
  p_user_id uuid,
  p_is_premium boolean
)
RETURNS TABLE(allowed boolean, used int, limit_val int)
LANGUAGE plpgsql VOLATILE
AS $$
DECLARE
  v_creates int;
  v_deletes int;
  v_net int;
  v_limit int;
BEGIN
  -- Acquire advisory lock per user to serialize concurrent budget creation checks.
  -- This prevents two concurrent transactions from both passing the limit check.
  -- The lock is released when the transaction commits or rolls back.
  PERFORM pg_advisory_xact_lock(hashtext('budget_creation_' || p_user_id::text));

  -- Count creates this calendar month
  SELECT COUNT(*)::int INTO v_creates
  FROM budget_creation_log
  WHERE user_id = p_user_id
    AND action = 'create'
    AND created_at >= date_trunc('month', now());

  -- Count deletes this calendar month
  SELECT COUNT(*)::int INTO v_deletes
  FROM budget_creation_log
  WHERE user_id = p_user_id
    AND action = 'delete'
    AND created_at >= date_trunc('month', now());

  v_net := v_creates - v_deletes;
  IF v_net < 0 THEN
    v_net := 0;
  END IF;

  IF p_is_premium THEN
    v_limit := 10;
  ELSE
    v_limit := 3;
  END IF;

  RETURN QUERY SELECT (v_net < v_limit), v_net, v_limit;
END;
$$;

ALTER FUNCTION fn_check_budget_creation_limit(uuid, boolean) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_check_budget_creation_limit(uuid, boolean) TO db_app;

-- ============================================================================
-- Function: fn_check_resource_count
-- Returns whether a budget can accept more of a given resource type
-- Used for read-only display (GET handlers). For atomic enforcement during
-- creates, the count check is embedded directly in the INSERT...WHERE clause.
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_check_resource_count(
  p_budget_id uuid,
  p_resource text
)
RETURNS TABLE(allowed boolean, current_count int, max_count int)
LANGUAGE plpgsql STABLE
AS $$
DECLARE
  v_count int;
  v_max int := 250;
BEGIN
  -- Note: RLS (budget access) is enforced by requireBudgetAccess middleware
  -- before this function is called. No redundant check here.

  IF p_resource = 'accounts' THEN
    SELECT COUNT(*)::int INTO v_count
    FROM accounts
    WHERE budget_id = p_budget_id;
  ELSIF p_resource = 'categories' THEN
    SELECT COUNT(*)::int INTO v_count
    FROM categories
    WHERE budget_id = p_budget_id;
  ELSIF p_resource = 'items' THEN
    SELECT COUNT(*)::int INTO v_count
    FROM items
    WHERE budget_id = p_budget_id;
  ELSE
    RAISE EXCEPTION 'Unknown resource type: %', p_resource;
  END IF;

  RETURN QUERY SELECT (v_count < v_max), v_count, v_max;
END;
$$;

ALTER FUNCTION fn_check_resource_count(uuid, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_check_resource_count(uuid, text) TO db_app;
