-- Migration 008: Equal History Retention for All Users
-- Update history retention to give all users (free and premium) the same 5-year retention policy

-- Drop existing function and recreate with new logic
CREATE OR REPLACE FUNCTION fn_enforce_history_retention(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_records_deleted INTEGER := 0;
  v_retention_cutoff TIMESTAMPTZ;
BEGIN
  -- All users: Keep 5 years + current year to date
  -- Calculate cutoff: 5 years before January 1st of current year
  v_retention_cutoff := (date_trunc('year', CURRENT_TIMESTAMP) - INTERVAL '5 years')::TIMESTAMPTZ;

  -- Delete records older than cutoff
  DELETE FROM history
  WHERE budget_id = p_budget_id
    AND created_at < v_retention_cutoff;

  GET DIAGNOSTICS v_records_deleted = ROW_COUNT;

  RETURN v_records_deleted;
END;
$$;

COMMENT ON FUNCTION fn_enforce_history_retention IS
  'Enforces history retention limits: 5 years + current year for all users (free and premium). Called after each history insert.';
