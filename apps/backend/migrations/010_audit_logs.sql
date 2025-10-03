-- ============================================================================
-- AUDIT LOGGING TABLE
-- ============================================================================
-- This migration adds an audit_logs table for tracking important system actions
-- such as budget imports, exports, and other significant operations.

-- Audit logs for tracking important system actions
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,

  -- Action details
  action VARCHAR(100) NOT NULL,  -- e.g. 'budget_import', 'budget_export', 'data_export'
  resource VARCHAR(50),          -- e.g. 'budget', 'user_data', 'account'
  resource_id UUID,               -- ID of the resource being acted upon
  details TEXT,                   -- Human-readable description of what happened

  -- Request context
  ip_address VARCHAR(45),        -- IPv4 or IPv6 address
  user_agent TEXT,                -- Browser/client user agent
  correlation_id VARCHAR(50),     -- For tracing related operations

  -- Result
  success BOOLEAN DEFAULT true,
  error_message TEXT,             -- If the action failed

  -- Metadata
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB                  -- Additional structured data
);

-- Indexes for audit logs
CREATE INDEX idx_audit_logs_user_id ON audit_logs(user_id);
CREATE INDEX idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_logs_action ON audit_logs(action);
CREATE INDEX idx_audit_logs_resource ON audit_logs(resource, resource_id);
CREATE INDEX idx_audit_logs_correlation_id ON audit_logs(correlation_id);