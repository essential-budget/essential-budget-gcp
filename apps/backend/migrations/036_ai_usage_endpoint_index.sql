-- Migration: Add composite index for ai_usage rate limiting queries
--
-- The countMonthlyRequestsByEndpoint() query filters on:
--   user_id, endpoint, created_at
--
-- Existing indexes only cover (user_id, created_at) or (endpoint) separately,
-- requiring a filter step after index lookup. This composite index allows
-- the query to use an index-only scan.

-- Create composite index for rate limiting queries
-- This optimizes queries like:
--   SELECT COUNT(*) FROM ai_usage
--   WHERE user_id = X AND endpoint = Y AND created_at >= date_trunc('month', NOW())
CREATE INDEX IF NOT EXISTS idx_ai_usage_user_endpoint_created
ON ai_usage(user_id, endpoint, created_at);

-- Set ownership and permissions
ALTER INDEX idx_ai_usage_user_endpoint_created OWNER TO db_owner;
