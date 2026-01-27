-- Migration: 023_job_execution_log
-- Description: Generic job execution log for all cron jobs
-- Created: 2026-01-25

-- ============================================================================
-- JOB EXECUTION LOG TABLE
-- ============================================================================
-- Tracks all cron job executions with status, timing, and error information.
-- Replaces the reconciliation_log table with a generic solution.

CREATE TABLE IF NOT EXISTS job_execution_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Job identification
  job_name VARCHAR(100) NOT NULL,           -- e.g., 'paddle-reconciliation', 'stats-hourly'
  job_id VARCHAR(50) NOT NULL,              -- Unique run ID for correlation

  -- Execution status
  status VARCHAR(20) NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'failed')),

  -- Timing
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  duration_ms INTEGER,                      -- Computed on completion

  -- Results
  result JSONB,                             -- Job-specific metrics/output
  error_message TEXT,                       -- Error message if failed
  error_stack TEXT,                         -- Stack trace for debugging

  -- Metadata
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for common queries
CREATE INDEX idx_job_execution_log_job_name ON job_execution_log(job_name);
CREATE INDEX idx_job_execution_log_started_at ON job_execution_log(started_at DESC);
CREATE INDEX idx_job_execution_log_status ON job_execution_log(status) WHERE status = 'failed';
CREATE INDEX idx_job_execution_log_job_name_started ON job_execution_log(job_name, started_at DESC);

-- Permissions
ALTER TABLE job_execution_log OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE ON job_execution_log TO db_app;

COMMENT ON TABLE job_execution_log IS 'Audit log of all cron job executions with status and error tracking';
COMMENT ON COLUMN job_execution_log.job_name IS 'Identifier for the job type (e.g., paddle-reconciliation)';
COMMENT ON COLUMN job_execution_log.job_id IS 'Unique identifier for this specific run';
COMMENT ON COLUMN job_execution_log.status IS 'Execution status: running, succeeded, or failed';
COMMENT ON COLUMN job_execution_log.result IS 'Job-specific output data as JSON';
COMMENT ON COLUMN job_execution_log.error_message IS 'Error message if the job failed';

-- ============================================================================
-- CLEANUP FUNCTION
-- ============================================================================
-- Removes old job execution logs to prevent unbounded growth.
-- Retention: 90 days for succeeded jobs, 180 days for failed jobs

CREATE OR REPLACE FUNCTION fn_cleanup_job_execution_logs(
  succeeded_retention_days INTEGER DEFAULT 90,
  failed_retention_days INTEGER DEFAULT 180
)
RETURNS TABLE(succeeded_deleted INTEGER, failed_deleted INTEGER) AS $$
DECLARE
  v_succeeded_deleted INTEGER;
  v_failed_deleted INTEGER;
BEGIN
  -- Delete old succeeded jobs
  WITH deleted AS (
    DELETE FROM job_execution_log
    WHERE status = 'succeeded'
      AND started_at < NOW() - (succeeded_retention_days || ' days')::INTERVAL
    RETURNING 1
  )
  SELECT COUNT(*)::INTEGER INTO v_succeeded_deleted FROM deleted;

  -- Delete old failed jobs (keep longer for debugging)
  WITH deleted AS (
    DELETE FROM job_execution_log
    WHERE status = 'failed'
      AND started_at < NOW() - (failed_retention_days || ' days')::INTERVAL
    RETURNING 1
  )
  SELECT COUNT(*)::INTEGER INTO v_failed_deleted FROM deleted;

  RETURN QUERY SELECT v_succeeded_deleted, v_failed_deleted;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_cleanup_job_execution_logs(INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cleanup_job_execution_logs(INTEGER, INTEGER) TO db_app;

-- ============================================================================
-- VIEW FOR RECENT JOB STATUS
-- ============================================================================
-- Quick overview of recent job executions and their status

CREATE OR REPLACE VIEW v_job_execution_summary AS
SELECT
  job_name,
  COUNT(*) FILTER (WHERE started_at > NOW() - INTERVAL '24 hours') AS runs_24h,
  COUNT(*) FILTER (WHERE status = 'succeeded' AND started_at > NOW() - INTERVAL '24 hours') AS succeeded_24h,
  COUNT(*) FILTER (WHERE status = 'failed' AND started_at > NOW() - INTERVAL '24 hours') AS failed_24h,
  MAX(started_at) AS last_run,
  MAX(CASE WHEN status = 'succeeded' THEN started_at END) AS last_success,
  MAX(CASE WHEN status = 'failed' THEN started_at END) AS last_failure,
  AVG(duration_ms) FILTER (WHERE status = 'succeeded' AND started_at > NOW() - INTERVAL '7 days') AS avg_duration_ms
FROM job_execution_log
WHERE started_at > NOW() - INTERVAL '7 days'
GROUP BY job_name
ORDER BY job_name;

ALTER VIEW v_job_execution_summary OWNER TO db_owner;
GRANT SELECT ON v_job_execution_summary TO db_app;

COMMENT ON VIEW v_job_execution_summary IS 'Summary of job executions over the last 7 days';

-- ============================================================================
-- MIGRATE EXISTING RECONCILIATION_LOG DATA (if any)
-- ============================================================================
-- Move existing reconciliation_log entries to the new generic table

INSERT INTO job_execution_log (
  job_name, job_id, status, started_at, completed_at, duration_ms, result, error_message, created_at
)
SELECT
  'paddle-reconciliation',
  job_id,
  CASE
    WHEN errors IS NOT NULL AND jsonb_array_length(errors) > 0 THEN 'failed'
    ELSE 'succeeded'
  END,
  started_at,
  completed_at,
  EXTRACT(EPOCH FROM (completed_at - started_at))::INTEGER * 1000,
  jsonb_build_object(
    'transactions_found', transactions_found,
    'transactions_processed', transactions_processed,
    'transactions_skipped', transactions_skipped,
    'transactions_failed', transactions_failed
  ),
  CASE
    WHEN errors IS NOT NULL AND jsonb_array_length(errors) > 0
    THEN errors->>0
    ELSE NULL
  END,
  created_at
FROM reconciliation_log
WHERE NOT EXISTS (
  SELECT 1 FROM job_execution_log WHERE job_name = 'paddle-reconciliation' AND job_id = reconciliation_log.job_id
);

-- Drop the old reconciliation_log table (optional - can keep for audit purposes)
-- Uncomment the following lines after verifying data migration:
-- DROP TABLE IF EXISTS reconciliation_log;
