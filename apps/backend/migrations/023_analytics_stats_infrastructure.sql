-- Migration: Analytics Stats Infrastructure
-- Creates stats_aggregates table and recreates audit_logs with proper indexes
-- Part of the analytics stats endpoint implementation

-- ============================================
-- 1. Create stats_aggregates table
-- ============================================

CREATE TABLE IF NOT EXISTS stats_aggregates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_type TEXT NOT NULL,          -- 'hourly', 'daily', 'weekly', 'monthly'
  period_start TIMESTAMPTZ NOT NULL,  -- Start of the period (UTC)
  metric_type TEXT NOT NULL,          -- 'user_signup', 'user_login', 'budget_created', etc.
  count BIGINT NOT NULL DEFAULT 0,    -- Total event count
  unique_count BIGINT,                -- Distinct users/budgets (nullable)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT stats_aggregates_unique UNIQUE (period_type, period_start, metric_type)
);

-- Indexes for fast lookups
CREATE INDEX IF NOT EXISTS idx_stats_aggregates_lookup
  ON stats_aggregates (metric_type, period_type, period_start DESC);

CREATE INDEX IF NOT EXISTS idx_stats_aggregates_period
  ON stats_aggregates (period_type, period_start DESC);

-- Update trigger for updated_at (uses fn_trigger_update_updated_at from 001_shared.sql)
DROP TRIGGER IF EXISTS trg_stats_aggregates_updated_at ON stats_aggregates;
CREATE TRIGGER trg_stats_aggregates_updated_at
  BEFORE UPDATE ON stats_aggregates
  FOR EACH ROW
  EXECUTE FUNCTION fn_trigger_update_updated_at();

COMMENT ON TABLE stats_aggregates IS 'Pre-aggregated analytics stats for fast dashboard queries';
COMMENT ON COLUMN stats_aggregates.period_type IS 'Aggregation period: hourly (7d), daily (90d), weekly (1y), monthly (forever)';
COMMENT ON COLUMN stats_aggregates.metric_type IS 'Metric: user_signup, user_login, budget_created, budget_accessed, mau, mab, backend_error';

-- ============================================
-- 2. Recreate audit_logs table (simple, non-partitioned)
-- ============================================

-- Drop existing indexes first
DROP INDEX IF EXISTS idx_audit_logs_action;
DROP INDEX IF EXISTS idx_audit_logs_correlation_id;
DROP INDEX IF EXISTS idx_audit_logs_created_at;
DROP INDEX IF EXISTS idx_audit_logs_resource;
DROP INDEX IF EXISTS idx_audit_logs_user_id;

-- Drop the existing table (it's empty, verified in planning)
DROP TABLE IF EXISTS audit_logs CASCADE;

-- Create simple audit_logs table (48h retention, cleaned by cron)
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID,
  action VARCHAR(100) NOT NULL,
  resource VARCHAR(50),
  resource_id UUID,
  details TEXT,
  ip_address VARCHAR(45),
  user_agent TEXT,
  correlation_id VARCHAR(50),
  success BOOLEAN DEFAULT true,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata JSONB
);

-- Indexes for aggregation queries and lookups
CREATE INDEX idx_audit_logs_action_created ON audit_logs (action, created_at DESC);
CREATE INDEX idx_audit_logs_user_created ON audit_logs (user_id, created_at DESC);
CREATE INDEX idx_audit_logs_created_at ON audit_logs (created_at DESC);
CREATE INDEX idx_audit_logs_correlation_id ON audit_logs (correlation_id) WHERE correlation_id IS NOT NULL;

COMMENT ON TABLE audit_logs IS 'Audit trail for user actions with 48h retention, cleaned by hourly cron';

-- ============================================
-- 3. Cleanup functions
-- ============================================

-- Function: Clean up old audit_logs (48h retention)
CREATE OR REPLACE FUNCTION fn_cleanup_old_audit_logs(retention_hours INTEGER DEFAULT 48)
RETURNS BIGINT AS $$
DECLARE
  deleted_count BIGINT;
BEGIN
  DELETE FROM audit_logs
  WHERE created_at < now() - (retention_hours || ' hours')::interval;

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION fn_cleanup_old_audit_logs IS 'Deletes audit_logs older than retention_hours (default 48h)';

-- Function: Clean up old stats_aggregates per retention policy
CREATE OR REPLACE FUNCTION fn_cleanup_old_stats_aggregates()
RETURNS TABLE (hourly_deleted BIGINT, daily_deleted BIGINT, weekly_deleted BIGINT) AS $$
DECLARE
  hourly_count BIGINT;
  daily_count BIGINT;
  weekly_count BIGINT;
BEGIN
  -- Delete hourly aggregates older than 7 days
  DELETE FROM stats_aggregates
  WHERE period_type = 'hourly'
    AND period_start < now() - interval '7 days';
  GET DIAGNOSTICS hourly_count = ROW_COUNT;

  -- Delete daily aggregates older than 90 days
  DELETE FROM stats_aggregates
  WHERE period_type = 'daily'
    AND period_start < now() - interval '90 days';
  GET DIAGNOSTICS daily_count = ROW_COUNT;

  -- Delete weekly aggregates older than 1 year
  DELETE FROM stats_aggregates
  WHERE period_type = 'weekly'
    AND period_start < now() - interval '1 year';
  GET DIAGNOSTICS weekly_count = ROW_COUNT;

  -- Monthly aggregates are kept forever

  RETURN QUERY SELECT hourly_count, daily_count, weekly_count;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION fn_cleanup_old_stats_aggregates IS 'Cleans up old stats_aggregates: hourly 7d, daily 90d, weekly 1y';

-- ============================================
-- 4. Set ownership and grant permissions
-- ============================================

-- Set ownership to db_owner (allows schema changes)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    ALTER TABLE stats_aggregates OWNER TO db_owner;
    ALTER TABLE audit_logs OWNER TO db_owner;
    ALTER FUNCTION fn_cleanup_old_audit_logs(INTEGER) OWNER TO db_owner;
    ALTER FUNCTION fn_cleanup_old_stats_aggregates() OWNER TO db_owner;
  END IF;
END $$;

-- Grant runtime permissions to db_app
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON stats_aggregates TO db_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON audit_logs TO db_app;
    GRANT EXECUTE ON FUNCTION fn_cleanup_old_audit_logs(INTEGER) TO db_app;
    GRANT EXECUTE ON FUNCTION fn_cleanup_old_stats_aggregates() TO db_app;
  END IF;
END $$;
