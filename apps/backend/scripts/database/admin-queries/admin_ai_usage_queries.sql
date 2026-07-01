-- ============================================================================
-- AI Usage Analytics Queries
-- ============================================================================
-- Reference script for running analytics functions.
-- All functions accept: 'day', 'week', 'month', 'year', 'all'
-- ============================================================================

-- Per-icon cost breakdown (grouped by correlation_id)
-- Shows each icon generated with full cost/time breakdown by API type
SELECT * FROM admin_ai_usage_per_icon('week');

-- Overall summary across all icons
-- Totals and averages for all icon generation
SELECT * FROM admin_ai_usage_summary('week');

-- Top users by cost
-- Identifies heavy users, their total spend, and error counts
SELECT * FROM admin_ai_usage_by_user('week');

-- Usage by endpoint/feature
-- Shows which features (icons, themes, etc.) cost the most
SELECT * FROM admin_ai_usage_by_endpoint('week');

-- Usage by AI model
-- Cost breakdown by model (Imagen, Gemini, Vision APIs)
SELECT * FROM admin_ai_usage_by_model('week');

-- Daily trend for charts
-- Time series data: daily costs, users, icons, errors
SELECT * FROM admin_ai_usage_daily_trend('week');

-- Error rates by endpoint and model
-- Shows failure rates and common error messages
SELECT * FROM admin_ai_usage_error_rate('week');

-- Response time percentiles
-- P50/P95/P99 latency by endpoint and model
SELECT * FROM admin_ai_usage_response_times('week');

-- Cache statistics
-- Cache hit rates and estimated savings for text models
SELECT * FROM admin_ai_usage_cache_stats('week');
