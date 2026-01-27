-- Migration: App Settings Table
-- Description: Key-value store for application settings and background job state
--
-- Used by:
-- - Paddle reconciliation job (stores paddle_last_synced_at)
-- - Future background jobs needing persistent state

-- ============================================================================
-- 1. APP SETTINGS TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS app_settings (
  key VARCHAR(255) PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Permissions
ALTER TABLE app_settings OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON app_settings TO db_app;

COMMENT ON TABLE app_settings IS 'Key-value store for application settings and job state';
COMMENT ON COLUMN app_settings.key IS 'Setting key (e.g., paddle_last_synced_at)';
COMMENT ON COLUMN app_settings.value IS 'Setting value (stored as text, parse as needed)';

-- ============================================================================
-- 2. RECONCILIATION LOG TABLE (for debugging/auditing)
-- ============================================================================
-- Tracks each reconciliation job run with stats and errors.
-- Useful for debugging webhook reliability issues.

CREATE TABLE IF NOT EXISTS reconciliation_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id VARCHAR(50) NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  transactions_found INTEGER,
  transactions_processed INTEGER,
  transactions_skipped INTEGER,
  transactions_failed INTEGER,
  errors JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for querying recent job runs
CREATE INDEX idx_reconciliation_log_started_at ON reconciliation_log(started_at DESC);

-- Permissions
ALTER TABLE reconciliation_log OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE ON reconciliation_log TO db_app;

COMMENT ON TABLE reconciliation_log IS 'Audit log of Paddle reconciliation job runs';
