-- Migration: AI Usage Analytics Views
-- Creates views and functions for analyzing AI usage costs per icon

-- Drop existing functions to allow return type changes
DROP FUNCTION IF EXISTS admin_ai_usage_per_icon(TEXT);
DROP FUNCTION IF EXISTS admin_ai_usage_summary(TEXT);
DROP FUNCTION IF EXISTS admin_ai_usage_by_user(TEXT);
DROP FUNCTION IF EXISTS admin_ai_usage_by_endpoint(TEXT);
DROP FUNCTION IF EXISTS admin_ai_usage_by_model(TEXT);
DROP FUNCTION IF EXISTS admin_ai_usage_daily_trend(TEXT);
DROP FUNCTION IF EXISTS admin_ai_usage_error_rate(TEXT);
DROP FUNCTION IF EXISTS admin_ai_usage_response_times(TEXT);
DROP FUNCTION IF EXISTS admin_ai_usage_cache_stats(TEXT);

-- ============================================================================
-- FUNCTION: AI Usage Per Icon (with time period filter)
-- ============================================================================
-- Returns detailed cost breakdown for each icon generated
--
-- Usage:
--   SELECT * FROM admin_ai_usage_per_icon('day');    -- Last 24 hours
--   SELECT * FROM admin_ai_usage_per_icon('week');   -- Last 7 days
--   SELECT * FROM admin_ai_usage_per_icon('month');  -- Last 30 days
--   SELECT * FROM admin_ai_usage_per_icon('year');   -- Last 365 days
--   SELECT * FROM admin_ai_usage_per_icon('all');    -- All time

CREATE OR REPLACE FUNCTION admin_ai_usage_per_icon(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  correlation_id TEXT,
  icon_set_id TEXT,
  icon_key TEXT,
  total_api_calls BIGINT,
  image_gen_calls BIGINT,
  moderation_calls BIGINT,
  text_mod_calls BIGINT,
  metadata_calls BIGINT,
  total_cost_cents NUMERIC,
  image_gen_cost_cents NUMERIC,
  moderation_cost_cents NUMERIC,
  text_mod_cost_cents NUMERIC,
  metadata_cost_cents NUMERIC,
  total_prompt_tokens BIGINT,
  total_completion_tokens BIGINT,
  total_tokens BIGINT,
  total_response_time_ms BIGINT,
  avg_response_time_ms BIGINT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
) AS $$
DECLARE
  cutoff_time TIMESTAMPTZ;
BEGIN
  -- Determine cutoff time based on period
  cutoff_time := CASE time_period
    WHEN 'day' THEN NOW() - INTERVAL '1 day'
    WHEN 'week' THEN NOW() - INTERVAL '7 days'
    WHEN 'month' THEN NOW() - INTERVAL '30 days'
    WHEN 'year' THEN NOW() - INTERVAL '365 days'
    WHEN 'all' THEN '1970-01-01'::TIMESTAMPTZ
    ELSE NOW() - INTERVAL '30 days'  -- Default to month
  END;

  RETURN QUERY
  SELECT
    a.correlation_id::TEXT AS correlation_id,
    (MAX(a.metadata->>'iconSetId'))::TEXT AS icon_set_id,
    (MAX(a.metadata->>'key'))::TEXT AS icon_key,
    COUNT(*)::BIGINT AS total_api_calls,
    COUNT(*) FILTER (WHERE a.model LIKE 'imagen%')::BIGINT AS image_gen_calls,
    COUNT(*) FILTER (WHERE a.model = 'vision-safesearch-text-detection')::BIGINT AS moderation_calls,
    COUNT(*) FILTER (WHERE a.model = 'natural-language-moderate-text')::BIGINT AS text_mod_calls,
    COUNT(*) FILTER (WHERE a.model LIKE 'gemini%')::BIGINT AS metadata_calls,
    SUM(a.total_cost_cents)::NUMERIC AS total_cost_cents,
    SUM(a.total_cost_cents) FILTER (WHERE a.model LIKE 'imagen%')::NUMERIC AS image_gen_cost_cents,
    SUM(a.total_cost_cents) FILTER (WHERE a.model = 'vision-safesearch-text-detection')::NUMERIC AS moderation_cost_cents,
    SUM(a.total_cost_cents) FILTER (WHERE a.model = 'natural-language-moderate-text')::NUMERIC AS text_mod_cost_cents,
    SUM(a.total_cost_cents) FILTER (WHERE a.model LIKE 'gemini%')::NUMERIC AS metadata_cost_cents,
    SUM(a.prompt_tokens)::BIGINT AS total_prompt_tokens,
    SUM(a.completion_tokens)::BIGINT AS total_completion_tokens,
    SUM(a.total_tokens)::BIGINT AS total_tokens,
    SUM(a.response_time_ms)::BIGINT AS total_response_time_ms,
    ROUND(AVG(a.response_time_ms))::BIGINT AS avg_response_time_ms,
    MIN(a.created_at) AS started_at,
    MAX(a.created_at) AS completed_at
  FROM ai_usage a
  WHERE a.endpoint LIKE 'generate.iconSetIcon%'
    AND a.created_at > cutoff_time
  GROUP BY a.correlation_id
  ORDER BY MIN(a.created_at) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_ai_usage_per_icon(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_ai_usage_per_icon(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: AI Usage Summary (with time period filter)
-- ============================================================================
-- Returns overall summary across all icons
--
-- Usage:
--   SELECT * FROM admin_ai_usage_summary('day');    -- Last 24 hours
--   SELECT * FROM admin_ai_usage_summary('week');   -- Last 7 days
--   SELECT * FROM admin_ai_usage_summary('month');  -- Last 30 days
--   SELECT * FROM admin_ai_usage_summary('year');   -- Last 365 days
--   SELECT * FROM admin_ai_usage_summary('all');    -- All time

CREATE OR REPLACE FUNCTION admin_ai_usage_summary(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  total_icons BIGINT,
  total_api_calls BIGINT,
  avg_calls_per_icon NUMERIC,
  total_cost_cents NUMERIC,
  avg_cost_per_icon_cents NUMERIC,
  image_gen_cost_cents NUMERIC,
  moderation_cost_cents NUMERIC,
  text_mod_cost_cents NUMERIC,
  metadata_cost_cents NUMERIC,
  total_prompt_tokens BIGINT,
  total_completion_tokens BIGINT,
  total_response_time_ms BIGINT,
  avg_time_per_icon_ms NUMERIC
) AS $$
DECLARE
  cutoff_time TIMESTAMPTZ;
BEGIN
  -- Determine cutoff time based on period
  cutoff_time := CASE time_period
    WHEN 'day' THEN NOW() - INTERVAL '1 day'
    WHEN 'week' THEN NOW() - INTERVAL '7 days'
    WHEN 'month' THEN NOW() - INTERVAL '30 days'
    WHEN 'year' THEN NOW() - INTERVAL '365 days'
    WHEN 'all' THEN '1970-01-01'::TIMESTAMPTZ
    ELSE NOW() - INTERVAL '30 days'  -- Default to month
  END;

  RETURN QUERY
  SELECT
    COUNT(DISTINCT a.correlation_id)::BIGINT AS total_icons,
    COUNT(*)::BIGINT AS total_api_calls,
    ROUND(COUNT(*)::NUMERIC / NULLIF(COUNT(DISTINCT a.correlation_id), 0), 2) AS avg_calls_per_icon,
    SUM(a.total_cost_cents)::NUMERIC AS total_cost_cents,
    ROUND(SUM(a.total_cost_cents) / NULLIF(COUNT(DISTINCT a.correlation_id), 0), 2) AS avg_cost_per_icon_cents,
    SUM(a.total_cost_cents) FILTER (WHERE a.model LIKE 'imagen%')::NUMERIC AS image_gen_cost_cents,
    SUM(a.total_cost_cents) FILTER (WHERE a.model = 'vision-safesearch-text-detection')::NUMERIC AS moderation_cost_cents,
    SUM(a.total_cost_cents) FILTER (WHERE a.model = 'natural-language-moderate-text')::NUMERIC AS text_mod_cost_cents,
    SUM(a.total_cost_cents) FILTER (WHERE a.model LIKE 'gemini%')::NUMERIC AS metadata_cost_cents,
    SUM(a.prompt_tokens)::BIGINT AS total_prompt_tokens,
    SUM(a.completion_tokens)::BIGINT AS total_completion_tokens,
    SUM(a.response_time_ms)::BIGINT AS total_response_time_ms,
    ROUND(SUM(a.response_time_ms)::NUMERIC / NULLIF(COUNT(DISTINCT a.correlation_id), 0)) AS avg_time_per_icon_ms
  FROM ai_usage a
  WHERE a.endpoint LIKE 'generate.iconSetIcon%'
    AND a.created_at > cutoff_time;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_ai_usage_summary(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_ai_usage_summary(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: AI Usage By User
-- ============================================================================
-- Returns usage breakdown by user (top users by cost)
--
-- Usage:
--   SELECT * FROM admin_ai_usage_by_user('month');
--   SELECT * FROM admin_ai_usage_by_user('week') LIMIT 10;  -- Top 10 users

CREATE OR REPLACE FUNCTION admin_ai_usage_by_user(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  user_id UUID,
  total_api_calls BIGINT,
  total_cost_cents NUMERIC,
  total_icons BIGINT,
  avg_cost_per_icon_cents NUMERIC,
  total_tokens BIGINT,
  total_response_time_ms BIGINT,
  error_count BIGINT,
  first_usage TIMESTAMPTZ,
  last_usage TIMESTAMPTZ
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
    a.user_id,
    COUNT(*)::BIGINT AS total_api_calls,
    SUM(a.total_cost_cents)::NUMERIC AS total_cost_cents,
    COUNT(DISTINCT a.correlation_id)::BIGINT AS total_icons,
    ROUND(SUM(a.total_cost_cents) / NULLIF(COUNT(DISTINCT a.correlation_id), 0), 2) AS avg_cost_per_icon_cents,
    SUM(a.total_tokens)::BIGINT AS total_tokens,
    SUM(a.response_time_ms)::BIGINT AS total_response_time_ms,
    COUNT(*) FILTER (WHERE a.error IS NOT NULL)::BIGINT AS error_count,
    MIN(a.created_at) AS first_usage,
    MAX(a.created_at) AS last_usage
  FROM ai_usage a
  WHERE a.created_at > cutoff_time
  GROUP BY a.user_id
  ORDER BY SUM(a.total_cost_cents) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_ai_usage_by_user(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_ai_usage_by_user(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: AI Usage By Endpoint
-- ============================================================================
-- Returns usage breakdown by endpoint/feature
--
-- Usage:
--   SELECT * FROM admin_ai_usage_by_endpoint('month');

CREATE OR REPLACE FUNCTION admin_ai_usage_by_endpoint(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  endpoint TEXT,
  total_api_calls BIGINT,
  total_cost_cents NUMERIC,
  avg_cost_cents NUMERIC,
  total_tokens BIGINT,
  avg_response_time_ms BIGINT,
  error_count BIGINT,
  error_rate_pct NUMERIC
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
    a.endpoint::TEXT,
    COUNT(*)::BIGINT AS total_api_calls,
    SUM(a.total_cost_cents)::NUMERIC AS total_cost_cents,
    ROUND(AVG(a.total_cost_cents), 4) AS avg_cost_cents,
    SUM(a.total_tokens)::BIGINT AS total_tokens,
    ROUND(AVG(a.response_time_ms))::BIGINT AS avg_response_time_ms,
    COUNT(*) FILTER (WHERE a.error IS NOT NULL)::BIGINT AS error_count,
    ROUND(100.0 * COUNT(*) FILTER (WHERE a.error IS NOT NULL) / NULLIF(COUNT(*), 0), 2) AS error_rate_pct
  FROM ai_usage a
  WHERE a.created_at > cutoff_time
  GROUP BY a.endpoint
  ORDER BY SUM(a.total_cost_cents) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_ai_usage_by_endpoint(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_ai_usage_by_endpoint(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: AI Usage By Model
-- ============================================================================
-- Returns usage breakdown by AI model
--
-- Usage:
--   SELECT * FROM admin_ai_usage_by_model('month');

CREATE OR REPLACE FUNCTION admin_ai_usage_by_model(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  model TEXT,
  usage_type TEXT,
  total_api_calls BIGINT,
  total_cost_cents NUMERIC,
  avg_cost_cents NUMERIC,
  total_tokens BIGINT,
  total_images BIGINT,
  avg_response_time_ms BIGINT,
  error_count BIGINT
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
    a.model::TEXT,
    a.usage_type::TEXT,
    COUNT(*)::BIGINT AS total_api_calls,
    SUM(a.total_cost_cents)::NUMERIC AS total_cost_cents,
    ROUND(AVG(a.total_cost_cents), 4) AS avg_cost_cents,
    SUM(a.total_tokens)::BIGINT AS total_tokens,
    SUM(a.image_count)::BIGINT AS total_images,
    ROUND(AVG(a.response_time_ms))::BIGINT AS avg_response_time_ms,
    COUNT(*) FILTER (WHERE a.error IS NOT NULL)::BIGINT AS error_count
  FROM ai_usage a
  WHERE a.created_at > cutoff_time
  GROUP BY a.model, a.usage_type
  ORDER BY SUM(a.total_cost_cents) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_ai_usage_by_model(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_ai_usage_by_model(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: AI Usage Daily Trend
-- ============================================================================
-- Returns daily usage for charting trends
--
-- Usage:
--   SELECT * FROM admin_ai_usage_daily_trend('month');
--   SELECT * FROM admin_ai_usage_daily_trend('week');

CREATE OR REPLACE FUNCTION admin_ai_usage_daily_trend(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  day DATE,
  total_api_calls BIGINT,
  total_cost_cents NUMERIC,
  total_icons BIGINT,
  unique_users BIGINT,
  total_tokens BIGINT,
  avg_response_time_ms BIGINT,
  error_count BIGINT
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
    DATE(a.created_at) AS day,
    COUNT(*)::BIGINT AS total_api_calls,
    SUM(a.total_cost_cents)::NUMERIC AS total_cost_cents,
    COUNT(DISTINCT a.correlation_id)::BIGINT AS total_icons,
    COUNT(DISTINCT a.user_id)::BIGINT AS unique_users,
    SUM(a.total_tokens)::BIGINT AS total_tokens,
    ROUND(AVG(a.response_time_ms))::BIGINT AS avg_response_time_ms,
    COUNT(*) FILTER (WHERE a.error IS NOT NULL)::BIGINT AS error_count
  FROM ai_usage a
  WHERE a.created_at > cutoff_time
  GROUP BY DATE(a.created_at)
  ORDER BY DATE(a.created_at) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_ai_usage_daily_trend(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_ai_usage_daily_trend(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: AI Usage Error Rate
-- ============================================================================
-- Returns error rates by endpoint and model
--
-- Usage:
--   SELECT * FROM admin_ai_usage_error_rate('month');

CREATE OR REPLACE FUNCTION admin_ai_usage_error_rate(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  endpoint TEXT,
  model TEXT,
  total_calls BIGINT,
  error_count BIGINT,
  error_rate_pct NUMERIC,
  common_errors TEXT[]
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
    a.endpoint::TEXT,
    a.model::TEXT,
    COUNT(*)::BIGINT AS total_calls,
    COUNT(*) FILTER (WHERE a.error IS NOT NULL)::BIGINT AS error_count,
    ROUND(100.0 * COUNT(*) FILTER (WHERE a.error IS NOT NULL) / NULLIF(COUNT(*), 0), 2) AS error_rate_pct,
    ARRAY_AGG(DISTINCT a.error) FILTER (WHERE a.error IS NOT NULL) AS common_errors
  FROM ai_usage a
  WHERE a.created_at > cutoff_time
  GROUP BY a.endpoint, a.model
  HAVING COUNT(*) FILTER (WHERE a.error IS NOT NULL) > 0
  ORDER BY COUNT(*) FILTER (WHERE a.error IS NOT NULL) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_ai_usage_error_rate(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_ai_usage_error_rate(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: AI Usage Response Times
-- ============================================================================
-- Returns response time percentiles by endpoint
--
-- Usage:
--   SELECT * FROM admin_ai_usage_response_times('month');

CREATE OR REPLACE FUNCTION admin_ai_usage_response_times(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  endpoint TEXT,
  model TEXT,
  total_calls BIGINT,
  min_ms BIGINT,
  p50_ms BIGINT,
  p95_ms BIGINT,
  p99_ms BIGINT,
  max_ms BIGINT,
  avg_ms BIGINT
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
    a.endpoint::TEXT,
    a.model::TEXT,
    COUNT(*)::BIGINT AS total_calls,
    MIN(a.response_time_ms)::BIGINT AS min_ms,
    PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY a.response_time_ms)::BIGINT AS p50_ms,
    PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY a.response_time_ms)::BIGINT AS p95_ms,
    PERCENTILE_CONT(0.99) WITHIN GROUP (ORDER BY a.response_time_ms)::BIGINT AS p99_ms,
    MAX(a.response_time_ms)::BIGINT AS max_ms,
    ROUND(AVG(a.response_time_ms))::BIGINT AS avg_ms
  FROM ai_usage a
  WHERE a.created_at > cutoff_time
  GROUP BY a.endpoint, a.model
  ORDER BY PERCENTILE_CONT(0.95) WITHIN GROUP (ORDER BY a.response_time_ms) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_ai_usage_response_times(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_ai_usage_response_times(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: AI Usage Cache Stats
-- ============================================================================
-- Returns cache hit rates and savings
--
-- Usage:
--   SELECT * FROM admin_ai_usage_cache_stats('month');

CREATE OR REPLACE FUNCTION admin_ai_usage_cache_stats(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  endpoint TEXT,
  model TEXT,
  total_calls BIGINT,
  cache_hits BIGINT,
  cache_misses BIGINT,
  cache_hit_rate_pct NUMERIC,
  total_cached_tokens BIGINT,
  estimated_savings_cents NUMERIC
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
    a.endpoint::TEXT,
    a.model::TEXT,
    COUNT(*)::BIGINT AS total_calls,
    COUNT(*) FILTER (WHERE a.cache_hit = true)::BIGINT AS cache_hits,
    COUNT(*) FILTER (WHERE a.cache_hit = false OR a.cache_hit IS NULL)::BIGINT AS cache_misses,
    ROUND(100.0 * COUNT(*) FILTER (WHERE a.cache_hit = true) / NULLIF(COUNT(*), 0), 2) AS cache_hit_rate_pct,
    SUM(a.cached_tokens)::BIGINT AS total_cached_tokens,
    -- Estimate savings: cached tokens cost 25% of normal, so savings = 75% of what full price would be
    -- Using Gemini Flash pricing as reference: 30 cents per 1M tokens
    ROUND(SUM(a.cached_tokens) * 0.30 * 0.75 / 1000000, 4) AS estimated_savings_cents
  FROM ai_usage a
  WHERE a.created_at > cutoff_time
    AND a.usage_type = 'text'  -- Only text models use caching
  GROUP BY a.endpoint, a.model
  ORDER BY COUNT(*) FILTER (WHERE a.cache_hit = true) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_ai_usage_cache_stats(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_ai_usage_cache_stats(TEXT) TO db_app;
