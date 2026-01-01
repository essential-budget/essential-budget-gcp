-- Migration: Add 'vision' to usage_type check constraint
-- The vision usage type is for Gemini API calls that analyze images (e.g., icon metadata suggestion)

-- Drop the existing check constraint and add updated one with 'vision'
ALTER TABLE ai_usage DROP CONSTRAINT IF EXISTS ai_usage_usage_type_check;

ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_usage_type_check
  CHECK (usage_type IN ('text', 'image', 'vision'));

-- Update materialized view to include vision requests
DROP MATERIALIZED VIEW IF EXISTS ai_usage_monthly;

CREATE MATERIALIZED VIEW ai_usage_monthly AS
SELECT
  user_id,
  date_trunc('month', created_at) AS month,
  SUM(prompt_tokens) AS prompt_tokens,
  SUM(completion_tokens) AS completion_tokens,
  SUM(total_tokens) AS total_tokens,
  SUM(prompt_cost_cents) AS prompt_cost_cents,
  SUM(completion_cost_cents) AS completion_cost_cents,
  SUM(total_cost_cents) AS total_cost_cents,
  AVG(response_time_ms) AS avg_response_time_ms,
  COUNT(*) FILTER (WHERE cache_hit = true) AS cache_hits,
  COUNT(*) FILTER (WHERE cache_hit = false) AS cache_misses,
  -- Breakdown by usage type
  COUNT(*) FILTER (WHERE usage_type = 'text') AS text_requests,
  COUNT(*) FILTER (WHERE usage_type = 'image') AS image_requests,
  COUNT(*) FILTER (WHERE usage_type = 'vision') AS vision_requests,
  SUM(image_count) AS total_images_generated,
  SUM(total_cost_cents) FILTER (WHERE usage_type = 'text') AS text_cost_cents,
  SUM(total_cost_cents) FILTER (WHERE usage_type = 'image') AS image_cost_cents,
  SUM(total_cost_cents) FILTER (WHERE usage_type = 'vision') AS vision_cost_cents,
  MAX(created_at) AS last_request_at
FROM ai_usage
GROUP BY user_id, date_trunc('month', created_at);

-- Recreate unique index for fast lookups
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_usage_monthly_user_month
  ON ai_usage_monthly(user_id, month);

-- Grant permissions
ALTER MATERIALIZED VIEW ai_usage_monthly OWNER TO db_owner;
GRANT SELECT ON ai_usage_monthly TO db_app;
