-- Migration: 034_ai_usage_free_column
-- Description: Add "free" boolean column to ai_usage to distinguish free-tier usage
-- Free usage (e.g., username moderation) does not count toward AI credits limit

-- Fix ownership so we can alter the table
ALTER TABLE ai_usage OWNER TO db_owner;

-- Add free column (defaults to false for existing records)
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS free BOOLEAN NOT NULL DEFAULT false;

-- Index for filtering free vs paid usage
CREATE INDEX IF NOT EXISTS idx_ai_usage_free ON ai_usage(free);

-- Update fn_check_monthly_ai_budget to exclude free usage from budget calculations
CREATE OR REPLACE FUNCTION fn_check_monthly_ai_budget(
  p_user_id UUID,
  p_limit_cents NUMERIC
)
RETURNS TABLE (
  allowed BOOLEAN,
  used_cents NUMERIC,
  limit_cents NUMERIC,
  remaining_cents NUMERIC,
  text_cost_cents NUMERIC,
  image_cost_cents NUMERIC,
  request_count BIGINT,
  image_count BIGINT
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.free = false), 0) <= p_limit_cents AS allowed,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.free = false), 0) AS used_cents,
    p_limit_cents AS limit_cents,
    GREATEST(0, p_limit_cents - COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.free = false), 0)) AS remaining_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 'text' AND au.free = false), 0) AS text_cost_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 'image' AND au.free = false), 0) AS image_cost_cents,
    COUNT(*) FILTER (WHERE au.free = false) AS request_count,
    COALESCE(SUM(au.image_count) FILTER (WHERE au.free = false), 0) AS image_count
  FROM ai_usage au
  WHERE au.user_id = p_user_id
    AND au.created_at >= date_trunc('month', NOW());
END;
$$ LANGUAGE plpgsql STABLE;

-- Ensure proper ownership and permissions
ALTER FUNCTION fn_check_monthly_ai_budget(UUID, NUMERIC) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_check_monthly_ai_budget(UUID, NUMERIC) TO db_app;

COMMENT ON COLUMN ai_usage.free IS 'If true, this usage does not count toward AI credits limit (e.g., username moderation)';
