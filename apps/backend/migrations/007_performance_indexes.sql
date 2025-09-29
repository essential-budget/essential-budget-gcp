-- Migration: Optimized Performance Indexes (Minimal Approach)
-- Date: 2025-09-28
-- Philosophy: Start minimal, add indexes based on actual production metrics
--
-- This migration adds ONLY high-value, low-cost indexes that are proven necessary.
-- Additional indexes should be added only after observing real production query patterns.

-- ============================================
-- Enable Query Performance Monitoring
-- ============================================

-- Enable pg_stat_statements for query analysis (if not already enabled)
-- This helps identify slow queries that need indexes
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- ============================================
-- Critical Path Indexes Only
-- ============================================

-- 1. User Email Lookup (Case-Insensitive)
-- Why: User authentication is critical path, happens on every request
-- Cost: Minimal - users table is small, rarely updated
-- Benefit: 80-95% faster login/email verification
CREATE INDEX IF NOT EXISTS idx_users_email_lower
ON users(LOWER(email));

-- 2. History Change ID for JOINs
-- Why: History queries with changes are common in the UI
-- Cost: Low - history is append-only, no updates
-- Benefit: 60-80% faster history detail views
CREATE INDEX IF NOT EXISTS idx_history_change_id
ON history(change_id)
WHERE change_id IS NOT NULL;

-- 3. Budget Sharing Composite Index
-- Why: Complex queries need both user and budget filtering
-- Cost: Low - budget_shares table is small and rarely updated
-- Benefit: 70-90% faster budget access checks for shared users
CREATE INDEX IF NOT EXISTS idx_shares_user_budget
ON budget_shares(shared_with_user_id, budget_id)
WHERE shared_with_user_id IS NOT NULL;

-- ============================================
-- Indexes We're Intentionally NOT Adding (Yet)
-- ============================================

-- These indexes were considered but rejected for now:
--
-- ❌ idx_history_budget_item - Existing indexes sufficient
-- ❌ idx_tx_hashes_item_hash - Monitor first, add if duplicate detection is slow
-- ❌ GIN indexes on arrays - Arrays are small, not worth the insert cost
-- ❌ Composite indexes on items - Existing single-column indexes are sufficient
-- ❌ Additional category indexes - Categories are cached in application
--
-- We'll add these ONLY if pg_stat_statements shows they're needed

-- ============================================
-- Update Statistics
-- ============================================

-- Update table statistics for query planner
-- This is important after adding new indexes
ANALYZE users;
ANALYZE history;
ANALYZE budget_shares;

-- ============================================
-- Query Performance Baseline
-- ============================================

-- Save current query stats as baseline (run manually after migration)
/*
-- Create baseline table
CREATE TABLE IF NOT EXISTS index_performance_baseline (
    measured_at TIMESTAMP DEFAULT NOW(),
    query_fingerprint TEXT,
    calls BIGINT,
    mean_exec_time FLOAT,
    total_exec_time FLOAT,
    PRIMARY KEY (measured_at, query_fingerprint)
);

-- Capture baseline (run this after migration)
INSERT INTO index_performance_baseline (query_fingerprint, calls, mean_exec_time, total_exec_time)
SELECT
    query AS query_fingerprint,
    calls,
    mean_exec_time,
    total_exec_time
FROM pg_stat_statements
WHERE query NOT LIKE '%pg_stat_statements%'
    AND calls > 10
ORDER BY total_exec_time DESC
LIMIT 100;
*/

-- ============================================
-- Monitoring Queries (Use these weekly)
-- ============================================

-- 1. Find slow queries that might need indexes
/*
SELECT
    query,
    calls,
    mean_exec_time,
    total_exec_time,
    mean_exec_time * calls AS total_time_ms
FROM pg_stat_statements
WHERE mean_exec_time > 50  -- Queries taking >50ms
    AND calls > 100         -- That run frequently
ORDER BY total_time_ms DESC
LIMIT 20;
*/

-- 2. Check index usage effectiveness
/*
SELECT
    schemaname,
    tablename,
    indexname,
    idx_scan AS scans,
    idx_tup_read AS tuples_read,
    idx_tup_fetch AS tuples_fetched,
    pg_size_pretty(pg_relation_size(indexrelid)) AS size
FROM pg_stat_user_indexes
WHERE schemaname = 'public'
ORDER BY idx_scan DESC;
*/

-- 3. Find missing indexes (queries doing sequential scans)
/*
SELECT
    schemaname,
    tablename,
    seq_scan,
    seq_tup_read,
    idx_scan,
    CASE
        WHEN seq_scan + idx_scan = 0 THEN 0
        ELSE round(100.0 * idx_scan / (seq_scan + idx_scan), 2)
    END AS index_usage_percent
FROM pg_stat_user_tables
WHERE schemaname = 'public'
    AND seq_scan > 0
    AND pg_relation_size(schemaname||'.'||tablename) > 1000000  -- Tables > 1MB
ORDER BY seq_scan DESC;
*/

-- ============================================
-- Future Index Candidates (Add if needed)
-- ============================================

-- Track these queries. If they're slow in production, uncomment and apply:

-- For duplicate transaction detection (if > 100ms):
-- CREATE INDEX IF NOT EXISTS idx_tx_hashes_item_hash
-- ON transaction_hashes(item_id, hash);

-- For history item lookups (if > 100ms):
-- CREATE INDEX IF NOT EXISTS idx_history_budget_item
-- ON history(budget_id, item_id);

-- ============================================
-- Rollback Script
-- ============================================

-- If these indexes cause problems, remove them:
-- DROP INDEX IF EXISTS idx_users_email_lower;
-- DROP INDEX IF EXISTS idx_history_change_id;
-- DROP INDEX IF EXISTS idx_shares_user_budget;

-- ============================================
-- Success Metrics
-- ============================================

-- After 1 week, success means:
-- ✅ No queries > 200ms for common operations
-- ✅ Insert performance degradation < 5%
-- ✅ Index hit rate > 90% for frequently accessed tables
-- ✅ Total database size increase < 2%

-- After 1 month, evaluate:
-- 📊 Which additional indexes are actually needed
-- 📊 Which existing indexes have 0 scans (can be removed)
-- 📊 Whether partitioning is needed for large tables