-- Migration 030: Add missing retention cleanup function for user_behavior_analytics
-- The other cleanup functions (fn_cleanup_old_frontend_errors, fn_cleanup_old_stats_aggregates)
-- already exist but aren't wired to cron jobs — that's handled in app code.

-- ============================================================================
-- CLEANUP FUNCTION: user_behavior_analytics
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_cleanup_old_user_behavior_analytics(
  p_retention_days INTEGER DEFAULT 180
)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM user_behavior_analytics
  WHERE created_at < NOW() - (p_retention_days || ' days')::INTERVAL;

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;

ALTER FUNCTION fn_cleanup_old_user_behavior_analytics(INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cleanup_old_user_behavior_analytics(INTEGER) TO db_app;
