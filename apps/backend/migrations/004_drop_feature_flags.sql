-- ============================================================================
-- Migration 004: Drop unused feature_flags table
-- Created: 2025-10-27
-- Purpose: Remove feature_flags table and associated objects that were only
--          used by the deleted GET /api/legal/features endpoint
-- ============================================================================

-- Drop trigger first (depends on table)
DROP TRIGGER IF EXISTS update_feature_flags_updated_at ON feature_flags;

-- Drop indexes
DROP INDEX IF EXISTS idx_feature_flags_user_id;
DROP INDEX IF EXISTS idx_feature_flags_feature_name;

-- Drop table
DROP TABLE IF EXISTS feature_flags;

-- ============================================================================
-- Note: rate_limit_log table is KEPT for future distributed rate limiting
--
-- Current state: The application uses in-memory rate limiting which does NOT
-- work correctly with multiple Cloud Run instances. Each instance has its own
-- rate limit counters, allowing users to bypass limits by hitting different
-- instances.
--
-- TODO: Implement distributed rate limiting using rate_limit_log table
-- Files to update:
--   - src/lib/security/rate-limiter.ts (currently uses in-memory Map)
--   - src/middleware/rate-limit.ts (currently uses in-memory Map)
--
-- See: apps/backend/src/middleware/rate-limit.ts:24 comment about Redis
-- The rate_limit_log table can serve as the shared state instead of Redis
-- ============================================================================
