/**
 * Migration 017: Support fractional cents in AI usage cost tracking
 *
 * Context:
 * - Original design used INTEGER for cost columns to "avoid floating point issues"
 * - With low-cost models (Flash-Lite: $0.10/$0.40 per 1M tokens), actual costs are fractional
 * - Example: 8,848 tokens input = 0.08848 cents (not 1 cent)
 * - User requested accurate costs without rounding: "I want accurate number. Not rounded."
 *
 * Solution:
 * - Change cost columns from INTEGER to NUMERIC(10,5)
 * - Supports up to $99,999.99999 per request (more than enough)
 * - 5 decimal places = 0.00001 cent precision (sub-millionth dollar)
 *
 * Breaking Changes:
 * - None - existing INTEGER values migrate cleanly to NUMERIC
 * - Application code already handles fractional values after removing Math.ceil()
 *
 * Dependencies:
 * - Must drop and recreate ai_usage_monthly materialized view (depends on total_cost_cents)
 */

-- Step 1: Drop dependent materialized view
DROP MATERIALIZED VIEW IF EXISTS ai_usage_monthly CASCADE;

-- Step 2: Change cost columns to support fractional cents
ALTER TABLE ai_usage
  ALTER COLUMN prompt_cost_cents TYPE NUMERIC(10,5),
  ALTER COLUMN completion_cost_cents TYPE NUMERIC(10,5),
  ALTER COLUMN total_cost_cents TYPE NUMERIC(10,5);

-- Step 3: Recreate materialized view with NUMERIC type for total_cost_cents
CREATE MATERIALIZED VIEW ai_usage_monthly AS
SELECT
  user_id,
  date_trunc('month', created_at) AS month,
  COUNT(*) AS request_count,
  SUM(total_tokens) AS total_tokens,
  SUM(prompt_tokens) AS prompt_tokens,
  SUM(completion_tokens) AS completion_tokens,
  SUM(total_cost_cents) AS total_cost_cents,
  AVG(response_time_ms) AS avg_response_time_ms,
  MAX(created_at) AS last_request_at
FROM ai_usage
GROUP BY user_id, date_trunc('month', created_at);

-- Step 4: Recreate index
CREATE UNIQUE INDEX idx_ai_usage_monthly_user_month ON ai_usage_monthly(user_id, month);

-- Step 5: Recreate refresh function
CREATE OR REPLACE FUNCTION fn_refresh_ai_usage_monthly()
RETURNS void AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY ai_usage_monthly;
END;
$$ LANGUAGE plpgsql;

-- Step 6: Add comments explaining the precision
COMMENT ON COLUMN ai_usage.prompt_cost_cents IS 'Cost in cents (supports fractional values for accurate tracking with low-cost models)';
COMMENT ON COLUMN ai_usage.completion_cost_cents IS 'Cost in cents (supports fractional values for accurate tracking with low-cost models)';
COMMENT ON COLUMN ai_usage.total_cost_cents IS 'Total cost in cents (supports fractional values for accurate tracking with low-cost models)';
