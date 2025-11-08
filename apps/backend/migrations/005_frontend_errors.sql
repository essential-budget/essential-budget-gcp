-- ============================================================================
-- FRONTEND ERROR LOGGING MIGRATION
-- ============================================================================
-- This migration adds infrastructure for logging frontend errors to help
-- debug production issues and improve application reliability.
--
-- Features:
-- - Captures uncaught React errors from ErrorBoundary
-- - Stores error details with user context
-- - Retention policy: 90 days (configurable)
--

-- Frontend errors table
CREATE TABLE frontend_errors (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Error details
  error_name TEXT NOT NULL,
  error_message TEXT NOT NULL,
  error_stack TEXT,
  component_stack TEXT,

  -- Context
  url TEXT NOT NULL,
  user_agent TEXT,
  app_version TEXT,

  -- Metadata
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for querying and cleanup
CREATE INDEX idx_frontend_errors_user_id ON frontend_errors(user_id);
CREATE INDEX idx_frontend_errors_created_at ON frontend_errors(created_at DESC);
CREATE INDEX idx_frontend_errors_error_name ON frontend_errors(error_name);

-- Comments
COMMENT ON TABLE frontend_errors IS 'Logs uncaught frontend errors from React ErrorBoundary for debugging production issues';
COMMENT ON COLUMN frontend_errors.error_name IS 'Error.name (e.g., TypeError, ReferenceError, SyntaxError)';
COMMENT ON COLUMN frontend_errors.error_message IS 'Error.message (user-facing error description)';
COMMENT ON COLUMN frontend_errors.error_stack IS 'Error.stack (full stack trace for debugging)';
COMMENT ON COLUMN frontend_errors.component_stack IS 'React component stack from ErrorInfo.componentStack';
COMMENT ON COLUMN frontend_errors.url IS 'Window.location.href at time of error';
COMMENT ON COLUMN frontend_errors.user_agent IS 'Navigator.userAgent for browser/device identification';
COMMENT ON COLUMN frontend_errors.app_version IS 'Application version from package.json';

-- Cleanup function: Delete errors older than 90 days
-- This keeps the table size manageable and complies with data retention policies
CREATE OR REPLACE FUNCTION fn_cleanup_old_frontend_errors()
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM frontend_errors
  WHERE created_at < NOW() - INTERVAL '90 days';

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION fn_cleanup_old_frontend_errors IS 'Deletes frontend error logs older than 90 days. Returns number of rows deleted.';

-- Row-level security: Users can only read their own errors
ALTER TABLE frontend_errors ENABLE ROW LEVEL SECURITY;

CREATE POLICY frontend_errors_select_own
  ON frontend_errors
  FOR SELECT
  USING (user_id = current_setting('app.current_user_id', TRUE)::UUID);

-- Backend can insert errors for any user (via service role)
CREATE POLICY frontend_errors_insert_backend
  ON frontend_errors
  FOR INSERT
  WITH CHECK (true);

COMMENT ON POLICY frontend_errors_select_own ON frontend_errors IS 'Users can only view their own error logs';
COMMENT ON POLICY frontend_errors_insert_backend ON frontend_errors IS 'Backend API (authenticated) can insert errors for any user';
