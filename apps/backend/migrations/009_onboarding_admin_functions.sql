-- Migration: Convert onboarding views to admin functions with time period filter
-- Replaces v_onboarding_funnel and v_daily_onboarding_metrics with parameterized functions

-- Drop old views
DROP VIEW IF EXISTS v_onboarding_funnel;
DROP VIEW IF EXISTS v_daily_onboarding_metrics;

-- Drop functions if they exist (for re-running migration)
DROP FUNCTION IF EXISTS admin_onboarding_funnel(TEXT);
DROP FUNCTION IF EXISTS admin_onboarding_daily_metrics(TEXT);
DROP FUNCTION IF EXISTS admin_onboarding_completion_rates(TEXT);
DROP FUNCTION IF EXISTS admin_onboarding_retention(TEXT);

-- ============================================================================
-- FUNCTION: Onboarding Funnel (with time period filter)
-- ============================================================================
-- Returns per-user progression through onboarding steps
--
-- Usage:
--   SELECT * FROM admin_onboarding_funnel('day');    -- Last 24 hours
--   SELECT * FROM admin_onboarding_funnel('week');   -- Last 7 days
--   SELECT * FROM admin_onboarding_funnel('month');  -- Last 30 days
--   SELECT * FROM admin_onboarding_funnel('year');   -- Last 365 days
--   SELECT * FROM admin_onboarding_funnel('all');    -- All time

CREATE OR REPLACE FUNCTION admin_onboarding_funnel(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  user_id UUID,
  user_created_at TIMESTAMPTZ,
  signup_at TIMESTAMPTZ,
  welcome_at TIMESTAMPTZ,
  first_budget_at TIMESTAMPTZ,
  first_account_at TIMESTAMPTZ,
  first_category_at TIMESTAMPTZ,
  first_item_at TIMESTAMPTZ,
  first_planner_at TIMESTAMPTZ,
  engagement_days BIGINT,
  last_activity TIMESTAMPTZ,
  completed_signup BOOLEAN,
  completed_welcome BOOLEAN,
  completed_budget BOOLEAN,
  completed_account BOOLEAN,
  completed_item BOOLEAN,
  completed_planner BOOLEAN,
  hours_to_budget NUMERIC,
  hours_to_planner NUMERIC,
  retention_status TEXT
) AS $$
DECLARE
  cutoff_time TIMESTAMPTZ;
BEGIN
  cutoff_time := CASE time_period
    WHEN 'day' THEN NOW() - INTERVAL '1 day'
    WHEN 'week' THEN NOW() - INTERVAL '7 days'
    WHEN 'month' THEN NOW() - INTERVAL '30 days'
    WHEN 'year' THEN NOW() - INTERVAL '365 days'
    WHEN 'all' THEN '1970-01-01'::TIMESTAMPTZ
    ELSE NOW() - INTERVAL '30 days'
  END;

  RETURN QUERY
  WITH user_events AS (
    SELECT
      uba.user_id,
      MIN(CASE WHEN uba.event_type = 'signup_complete' THEN uba.created_at END) as signup_at,
      MIN(CASE WHEN uba.event_type = 'welcome_completed' THEN uba.created_at END) as welcome_at,
      MIN(CASE WHEN uba.event_type = 'budget_created' THEN uba.created_at END) as first_budget_at,
      MIN(CASE WHEN uba.event_type = 'account_added' THEN uba.created_at END) as first_account_at,
      MIN(CASE WHEN uba.event_type = 'category_added' THEN uba.created_at END) as first_category_at,
      MIN(CASE WHEN uba.event_type = 'item_added' THEN uba.created_at END) as first_item_at,
      MIN(CASE WHEN uba.event_type = 'planner_viewed' THEN uba.created_at END) as first_planner_at,
      COUNT(DISTINCT CASE WHEN uba.event_category = 'engagement' THEN DATE(uba.created_at) END) as engagement_days,
      MAX(uba.created_at) as last_activity
    FROM user_behavior_analytics uba
    GROUP BY uba.user_id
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
    COALESCE(ue.engagement_days, 0)::BIGINT as engagement_days,
    ue.last_activity,
    (ue.signup_at IS NOT NULL) as completed_signup,
    (ue.welcome_at IS NOT NULL) as completed_welcome,
    (ue.first_budget_at IS NOT NULL) as completed_budget,
    (ue.first_account_at IS NOT NULL) as completed_account,
    (ue.first_item_at IS NOT NULL) as completed_item,
    (ue.first_planner_at IS NOT NULL) as completed_planner,
    ROUND(EXTRACT(EPOCH FROM (ue.first_budget_at - u.created_at)) / 3600, 1) as hours_to_budget,
    ROUND(EXTRACT(EPOCH FROM (ue.first_planner_at - u.created_at)) / 3600, 1) as hours_to_planner,
    CASE
      WHEN ue.last_activity >= NOW() - INTERVAL '7 days' THEN 'active'
      WHEN ue.last_activity >= NOW() - INTERVAL '30 days' THEN 'dormant'
      ELSE 'churned'
    END as retention_status
  FROM users u
  LEFT JOIN user_events ue ON u.id = ue.user_id
  WHERE u.created_at > cutoff_time
  ORDER BY u.created_at DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_onboarding_funnel(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_onboarding_funnel(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: Onboarding Daily Metrics (with time period filter)
-- ============================================================================
-- Returns daily aggregates of onboarding events
--
-- Usage:
--   SELECT * FROM admin_onboarding_daily_metrics('week');
--   SELECT * FROM admin_onboarding_daily_metrics('month');

CREATE OR REPLACE FUNCTION admin_onboarding_daily_metrics(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  date DATE,
  signups BIGINT,
  welcome_completed BIGINT,
  budgets_created BIGINT,
  accounts_added BIGINT,
  items_added BIGINT,
  planners_viewed BIGINT,
  daily_active_users BIGINT
) AS $$
DECLARE
  cutoff_time TIMESTAMPTZ;
BEGIN
  cutoff_time := CASE time_period
    WHEN 'day' THEN NOW() - INTERVAL '1 day'
    WHEN 'week' THEN NOW() - INTERVAL '7 days'
    WHEN 'month' THEN NOW() - INTERVAL '30 days'
    WHEN 'year' THEN NOW() - INTERVAL '365 days'
    WHEN 'all' THEN '1970-01-01'::TIMESTAMPTZ
    ELSE NOW() - INTERVAL '30 days'
  END;

  RETURN QUERY
  SELECT
    DATE(uba.created_at) as date,
    COUNT(DISTINCT CASE WHEN uba.event_type = 'signup_complete' THEN uba.user_id END)::BIGINT as signups,
    COUNT(DISTINCT CASE WHEN uba.event_type = 'welcome_completed' THEN uba.user_id END)::BIGINT as welcome_completed,
    COUNT(DISTINCT CASE WHEN uba.event_type = 'budget_created' THEN uba.user_id END)::BIGINT as budgets_created,
    COUNT(DISTINCT CASE WHEN uba.event_type = 'account_added' THEN uba.user_id END)::BIGINT as accounts_added,
    COUNT(DISTINCT CASE WHEN uba.event_type = 'item_added' THEN uba.user_id END)::BIGINT as items_added,
    COUNT(DISTINCT CASE WHEN uba.event_type = 'planner_viewed' THEN uba.user_id END)::BIGINT as planners_viewed,
    COUNT(DISTINCT uba.user_id)::BIGINT as daily_active_users
  FROM user_behavior_analytics uba
  WHERE uba.created_at > cutoff_time
  GROUP BY DATE(uba.created_at)
  ORDER BY date DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_onboarding_daily_metrics(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_onboarding_daily_metrics(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: Onboarding Completion Rates (with time period filter)
-- ============================================================================
-- Returns funnel completion rates as percentages
--
-- Usage:
--   SELECT * FROM admin_onboarding_completion_rates('month');

CREATE OR REPLACE FUNCTION admin_onboarding_completion_rates(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  total_users BIGINT,
  signups BIGINT,
  welcome_completed BIGINT,
  budgets_created BIGINT,
  accounts_added BIGINT,
  items_added BIGINT,
  planners_viewed BIGINT,
  budget_rate_pct NUMERIC,
  planner_rate_pct NUMERIC
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    COUNT(*)::BIGINT as total_users,
    COUNT(*) FILTER (WHERE f.completed_signup)::BIGINT as signups,
    COUNT(*) FILTER (WHERE f.completed_welcome)::BIGINT as welcome_completed,
    COUNT(*) FILTER (WHERE f.completed_budget)::BIGINT as budgets_created,
    COUNT(*) FILTER (WHERE f.completed_account)::BIGINT as accounts_added,
    COUNT(*) FILTER (WHERE f.completed_item)::BIGINT as items_added,
    COUNT(*) FILTER (WHERE f.completed_planner)::BIGINT as planners_viewed,
    ROUND(100.0 * COUNT(*) FILTER (WHERE f.completed_budget) / NULLIF(COUNT(*), 0), 1) as budget_rate_pct,
    ROUND(100.0 * COUNT(*) FILTER (WHERE f.completed_planner) / NULLIF(COUNT(*), 0), 1) as planner_rate_pct
  FROM admin_onboarding_funnel(time_period) f;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_onboarding_completion_rates(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_onboarding_completion_rates(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: Onboarding Retention (with time period filter)
-- ============================================================================
-- Returns retention status breakdown
--
-- Usage:
--   SELECT * FROM admin_onboarding_retention('month');

CREATE OR REPLACE FUNCTION admin_onboarding_retention(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  retention_status TEXT,
  user_count BIGINT,
  percentage NUMERIC
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    f.retention_status,
    COUNT(*)::BIGINT as user_count,
    ROUND(100.0 * COUNT(*) / NULLIF(SUM(COUNT(*)) OVER(), 0), 1) as percentage
  FROM admin_onboarding_funnel(time_period) f
  GROUP BY f.retention_status
  ORDER BY user_count DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_onboarding_retention(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_onboarding_retention(TEXT) TO db_app;
