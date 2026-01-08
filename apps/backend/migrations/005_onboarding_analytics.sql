-- Migration: Onboarding Analytics and User Behavior Tracking
-- Purpose: Track user behavior events for onboarding optimization and retention analysis

-- =============================================================================
-- USER BEHAVIOR ANALYTICS TABLE
-- =============================================================================

CREATE TABLE IF NOT EXISTS user_behavior_analytics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    event_type VARCHAR(50) NOT NULL,
    event_category VARCHAR(50) NOT NULL,
    page_path TEXT,
    metadata JSONB DEFAULT '{}',
    session_id TEXT,
    correlation_id VARCHAR(50),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for querying user's events
CREATE INDEX IF NOT EXISTS idx_user_behavior_user_created
    ON user_behavior_analytics(user_id, created_at DESC);

-- Index for event type analysis
CREATE INDEX IF NOT EXISTS idx_user_behavior_event_category
    ON user_behavior_analytics(event_category, event_type, created_at DESC);

-- Index for session analysis
CREATE INDEX IF NOT EXISTS idx_user_behavior_session
    ON user_behavior_analytics(session_id, created_at);

-- Index for funnel analysis (signup -> budget -> account -> item -> planner)
CREATE INDEX IF NOT EXISTS idx_user_behavior_funnel
    ON user_behavior_analytics(user_id, event_type, created_at);

COMMENT ON TABLE user_behavior_analytics IS 'Tracks user behavior events for onboarding and retention analysis';
COMMENT ON COLUMN user_behavior_analytics.event_type IS 'Specific event: signup_complete, budget_created, account_added, item_added, planner_viewed, etc.';
COMMENT ON COLUMN user_behavior_analytics.event_category IS 'Event category: onboarding, engagement, retention, feature_usage';

-- =============================================================================
-- ADD ONBOARDING FIELDS TO USER_SETTINGS
-- =============================================================================

-- Add welcome_complete flag
ALTER TABLE user_settings
ADD COLUMN IF NOT EXISTS welcome_complete BOOLEAN DEFAULT FALSE;

-- Add onboarding checklist as JSONB
ALTER TABLE user_settings
ADD COLUMN IF NOT EXISTS onboarding JSONB DEFAULT '{}';

-- Add sample_budget_created flag to track if we've created demo data
ALTER TABLE user_settings
ADD COLUMN IF NOT EXISTS sample_budget_created BOOLEAN DEFAULT FALSE;

COMMENT ON COLUMN user_settings.welcome_complete IS 'Whether user has completed the welcome modal';
COMMENT ON COLUMN user_settings.onboarding IS 'Onboarding checklist progress as JSONB';
COMMENT ON COLUMN user_settings.sample_budget_created IS 'Whether sample budget was created for this user';

-- =============================================================================
-- ONBOARDING ANALYTICS VIEW
-- =============================================================================

CREATE OR REPLACE VIEW v_onboarding_funnel AS
WITH user_events AS (
    SELECT
        user_id,
        MIN(CASE WHEN event_type = 'signup_complete' THEN created_at END) as signup_at,
        MIN(CASE WHEN event_type = 'welcome_completed' THEN created_at END) as welcome_at,
        MIN(CASE WHEN event_type = 'budget_created' THEN created_at END) as first_budget_at,
        MIN(CASE WHEN event_type = 'account_added' THEN created_at END) as first_account_at,
        MIN(CASE WHEN event_type = 'category_added' THEN created_at END) as first_category_at,
        MIN(CASE WHEN event_type = 'item_added' THEN created_at END) as first_item_at,
        MIN(CASE WHEN event_type = 'planner_viewed' THEN created_at END) as first_planner_at,
        COUNT(DISTINCT CASE WHEN event_category = 'engagement' THEN DATE(created_at) END) as engagement_days,
        MAX(created_at) as last_activity
    FROM user_behavior_analytics
    GROUP BY user_id
)
SELECT
    u.id as user_id,
    u.created_at as user_created_at,
    ue.signup_at,
    ue.welcome_at,
    ue.first_budget_at,
    ue.first_account_at,
    ue.first_category_at,
    ue.first_item_at,
    ue.first_planner_at,
    ue.engagement_days,
    ue.last_activity,
    -- Funnel completion flags
    ue.signup_at IS NOT NULL as completed_signup,
    ue.welcome_at IS NOT NULL as completed_welcome,
    ue.first_budget_at IS NOT NULL as completed_budget,
    ue.first_account_at IS NOT NULL as completed_account,
    ue.first_item_at IS NOT NULL as completed_item,
    ue.first_planner_at IS NOT NULL as completed_planner,
    -- Time to complete each step (in hours)
    EXTRACT(EPOCH FROM (ue.first_budget_at - u.created_at)) / 3600 as hours_to_budget,
    EXTRACT(EPOCH FROM (ue.first_planner_at - u.created_at)) / 3600 as hours_to_planner,
    -- Retention indicators
    CASE
        WHEN ue.last_activity >= NOW() - INTERVAL '7 days' THEN 'active'
        WHEN ue.last_activity >= NOW() - INTERVAL '30 days' THEN 'dormant'
        ELSE 'churned'
    END as retention_status
FROM users u
LEFT JOIN user_events ue ON u.id = ue.user_id;

COMMENT ON VIEW v_onboarding_funnel IS 'Tracks user progression through onboarding funnel and retention status';

-- =============================================================================
-- DAILY ONBOARDING METRICS VIEW
-- =============================================================================

CREATE OR REPLACE VIEW v_daily_onboarding_metrics AS
SELECT
    DATE(created_at) as date,
    COUNT(DISTINCT CASE WHEN event_type = 'signup_complete' THEN user_id END) as signups,
    COUNT(DISTINCT CASE WHEN event_type = 'welcome_completed' THEN user_id END) as welcome_completed,
    COUNT(DISTINCT CASE WHEN event_type = 'budget_created' THEN user_id END) as budgets_created,
    COUNT(DISTINCT CASE WHEN event_type = 'account_added' THEN user_id END) as accounts_added,
    COUNT(DISTINCT CASE WHEN event_type = 'item_added' THEN user_id END) as items_added,
    COUNT(DISTINCT CASE WHEN event_type = 'planner_viewed' THEN user_id END) as planners_viewed,
    COUNT(DISTINCT user_id) as daily_active_users
FROM user_behavior_analytics
WHERE created_at >= NOW() - INTERVAL '90 days'
GROUP BY DATE(created_at)
ORDER BY date DESC;

COMMENT ON VIEW v_daily_onboarding_metrics IS 'Daily aggregates of onboarding events for trend analysis';

-- =============================================================================
-- PERMISSIONS
-- =============================================================================

ALTER TABLE user_behavior_analytics OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_behavior_analytics TO db_app;

-- =============================================================================
-- FUNCTION: Track onboarding event (fire-and-forget pattern)
-- =============================================================================

CREATE OR REPLACE FUNCTION fn_track_onboarding_event(
    p_user_id UUID,
    p_event_type VARCHAR(50),
    p_event_category VARCHAR(50) DEFAULT 'onboarding',
    p_page_path TEXT DEFAULT NULL,
    p_metadata JSONB DEFAULT '{}',
    p_session_id TEXT DEFAULT NULL,
    p_correlation_id VARCHAR(50) DEFAULT NULL
) RETURNS UUID AS $$
DECLARE
    v_event_id UUID;
BEGIN
    INSERT INTO user_behavior_analytics (
        user_id, event_type, event_category, page_path,
        metadata, session_id, correlation_id
    ) VALUES (
        p_user_id, p_event_type, p_event_category, p_page_path,
        p_metadata, p_session_id, p_correlation_id
    )
    RETURNING id INTO v_event_id;

    -- Also update onboarding checklist if relevant
    IF p_event_type = 'budget_created' THEN
        UPDATE user_settings
        SET onboarding = COALESCE(onboarding, '{}') || '{"createdBudget": true}'::jsonb,
            updated_at = NOW()
        WHERE user_id = p_user_id;
    ELSIF p_event_type = 'account_added' THEN
        UPDATE user_settings
        SET onboarding = COALESCE(onboarding, '{}') || '{"addedAccount": true}'::jsonb,
            updated_at = NOW()
        WHERE user_id = p_user_id;
    ELSIF p_event_type = 'category_added' THEN
        UPDATE user_settings
        SET onboarding = COALESCE(onboarding, '{}') || '{"addedCategory": true}'::jsonb,
            updated_at = NOW()
        WHERE user_id = p_user_id;
    ELSIF p_event_type = 'item_added' THEN
        UPDATE user_settings
        SET onboarding = COALESCE(onboarding, '{}') || '{"addedItem": true}'::jsonb,
            updated_at = NOW()
        WHERE user_id = p_user_id;
    ELSIF p_event_type = 'planner_viewed' THEN
        UPDATE user_settings
        SET onboarding = COALESCE(onboarding, '{}') || '{"viewedPlanner": true}'::jsonb,
            updated_at = NOW()
        WHERE user_id = p_user_id;
    ELSIF p_event_type = 'welcome_completed' THEN
        UPDATE user_settings
        SET welcome_complete = TRUE,
            updated_at = NOW()
        WHERE user_id = p_user_id;
    END IF;

    RETURN v_event_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_track_onboarding_event OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_track_onboarding_event TO db_app;

COMMENT ON FUNCTION fn_track_onboarding_event IS 'Tracks an onboarding event and updates checklist automatically';
