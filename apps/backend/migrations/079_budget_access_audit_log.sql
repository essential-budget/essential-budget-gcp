-- Migration: 079_budget_access_audit_log
-- Purpose: Create audit log table for budget access changes (3-year retention for legal compliance)
--
-- This table tracks ALL budget access changes including:
-- - invited: User was invited to a budget
-- - accepted: User accepted an invitation
-- - declined: User declined an invitation
-- - revoked: Owner revoked an invitation before acceptance
-- - removed: Owner removed a user's access
-- - left: User voluntarily left a budget
-- - permission_changed: User's permission level was changed
-- - expired: Access expired (if expires_at was set)
-- - owner_promoted: User was promoted to owner
-- - owner_demoted: Owner was demoted to editor/viewer
--
-- Unlike budget_access table which only shows current state, this table
-- preserves the complete history for security audits and legal compliance.

-- 1. Create the audit log table
CREATE TABLE IF NOT EXISTS budget_access_audit_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- The budget being accessed
    budget_id UUID NOT NULL,

    -- The user whose access changed (may be deleted, so no FK constraint)
    affected_user_id UUID NOT NULL,

    -- The user who performed the action (NULL for system actions like expiration)
    actor_user_id UUID,

    -- Type of access change
    event_type TEXT NOT NULL CHECK (event_type IN (
        'invited',
        'accepted',
        'declined',
        'revoked',
        'removed',
        'left',
        'permission_changed',
        'expired',
        'owner_promoted',
        'owner_demoted',
        'public_added',      -- User added a public budget to their list
        'public_removed'     -- User removed a public budget from their list
    )),

    -- Permission level at time of event (view, edit, owner)
    permission_level TEXT,

    -- Previous permission level (for permission_changed events)
    previous_permission_level TEXT,

    -- Additional context (email invited, reason for removal, etc.)
    details JSONB,

    -- IP address of actor (for security audits)
    ip_address INET,

    -- User agent of actor
    user_agent TEXT,

    -- Correlation ID for request tracing
    correlation_id TEXT,

    -- Timestamp of the event
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Set ownership
ALTER TABLE budget_access_audit_log OWNER TO db_owner;

-- Grant permissions to application role
GRANT SELECT, INSERT ON budget_access_audit_log TO db_app;
-- Note: No UPDATE or DELETE - audit logs are immutable

-- 2. Create indexes for common queries

-- Query by budget (see all access changes for a budget)
CREATE INDEX IF NOT EXISTS idx_budget_access_audit_log_budget_id
ON budget_access_audit_log (budget_id, created_at DESC);

-- Query by affected user (see all budgets a user was added to/removed from)
CREATE INDEX IF NOT EXISTS idx_budget_access_audit_log_affected_user
ON budget_access_audit_log (affected_user_id, created_at DESC);

-- Query by actor (see all actions performed by a user)
CREATE INDEX IF NOT EXISTS idx_budget_access_audit_log_actor
ON budget_access_audit_log (actor_user_id, created_at DESC)
WHERE actor_user_id IS NOT NULL;

-- Query by event type (e.g., find all removals)
CREATE INDEX IF NOT EXISTS idx_budget_access_audit_log_event_type
ON budget_access_audit_log (event_type, created_at DESC);

-- Query by date range (for compliance reports)
CREATE INDEX IF NOT EXISTS idx_budget_access_audit_log_created_at
ON budget_access_audit_log (created_at DESC);

-- 3. Create function to log budget access events
CREATE OR REPLACE FUNCTION fn_log_budget_access_event(
    p_budget_id UUID,
    p_affected_user_id UUID,
    p_actor_user_id UUID,
    p_event_type TEXT,
    p_permission_level TEXT DEFAULT NULL,
    p_previous_permission_level TEXT DEFAULT NULL,
    p_details JSONB DEFAULT NULL,
    p_ip_address INET DEFAULT NULL,
    p_user_agent TEXT DEFAULT NULL,
    p_correlation_id TEXT DEFAULT NULL
)
RETURNS UUID AS $$
DECLARE
    v_log_id UUID;
BEGIN
    INSERT INTO budget_access_audit_log (
        budget_id,
        affected_user_id,
        actor_user_id,
        event_type,
        permission_level,
        previous_permission_level,
        details,
        ip_address,
        user_agent,
        correlation_id
    ) VALUES (
        p_budget_id,
        p_affected_user_id,
        p_actor_user_id,
        p_event_type,
        p_permission_level,
        p_previous_permission_level,
        p_details,
        p_ip_address,
        p_user_agent,
        p_correlation_id
    )
    RETURNING id INTO v_log_id;

    RETURN v_log_id;
END;
$$ LANGUAGE plpgsql;

-- Set ownership and permissions for function
ALTER FUNCTION fn_log_budget_access_event OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_log_budget_access_event TO db_app;

-- 4. Create function to clean up old audit logs (retention policy: 3 years)
CREATE OR REPLACE FUNCTION fn_cleanup_budget_access_audit_logs(
    p_retention_days INTEGER DEFAULT 1095  -- 3 years = 365 * 3
)
RETURNS INTEGER AS $$
DECLARE
    v_deleted_count INTEGER;
BEGIN
    DELETE FROM budget_access_audit_log
    WHERE created_at < NOW() - (p_retention_days || ' days')::INTERVAL;

    GET DIAGNOSTICS v_deleted_count = ROW_COUNT;

    RETURN v_deleted_count;
END;
$$ LANGUAGE plpgsql;

-- Set ownership and permissions for cleanup function
ALTER FUNCTION fn_cleanup_budget_access_audit_logs OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cleanup_budget_access_audit_logs TO db_app;

-- 5. Add comments for documentation
COMMENT ON TABLE budget_access_audit_log IS
    'Immutable audit log of all budget access changes. Retained for 3 years for legal compliance. Records who was invited, accepted, declined, removed, left, had permissions changed, etc.';

COMMENT ON COLUMN budget_access_audit_log.affected_user_id IS
    'The user whose access was changed. No FK constraint as user may be deleted.';

COMMENT ON COLUMN budget_access_audit_log.actor_user_id IS
    'The user who performed the action. NULL for system actions like automatic expiration.';

COMMENT ON COLUMN budget_access_audit_log.event_type IS
    'Type of access change: invited, accepted, declined, revoked, removed, left, permission_changed, expired, owner_promoted, owner_demoted, public_added, public_removed';

COMMENT ON COLUMN budget_access_audit_log.details IS
    'Additional context as JSON: invited email, removal reason, previous/new permission, etc.';

COMMENT ON FUNCTION fn_cleanup_budget_access_audit_logs IS
    'Removes audit logs older than retention period (default 3 years). Should be run periodically via cron job.';
