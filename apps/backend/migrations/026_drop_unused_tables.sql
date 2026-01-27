-- =============================================================================
-- Migration 026: Drop unused tables
-- =============================================================================
-- Drops 10 tables that have no runtime application references.
-- See docs/core-platform/database/unused-tables.md for full analysis.
--
-- Categories:
--   1. Legacy _old tables (3) — replaced by partitioned equivalents
--   2. Dead feature tables (7) — never wired up or abandoned
--
-- Dependent objects dropped:
--   - 4 views: v_affiliate_performance, v_affiliate_trends, v_user_engagement,
--              v_item_event_changes
--   - 1 function: fn_expire_old_ai_sessions
--   - Inter-table FKs between _old tables (handled by CASCADE)
-- =============================================================================

-- ============================================================================
-- 1. Drop views that depend on tables being removed
-- ============================================================================

DROP VIEW IF EXISTS v_affiliate_performance;
DROP VIEW IF EXISTS v_affiliate_trends;
DROP VIEW IF EXISTS v_user_engagement;
DROP VIEW IF EXISTS v_item_event_changes;

-- ============================================================================
-- 2. Drop function that references ai_sessions
-- ============================================================================

DROP FUNCTION IF EXISTS fn_expire_old_ai_sessions(timestamptz);

-- ============================================================================
-- 3. Drop dead feature tables
-- ============================================================================

-- Affiliate/offers system (entirely dead code — no runtime queries)
DROP TABLE IF EXISTS affiliate_analytics;
DROP TABLE IF EXISTS affiliates;

-- AI chat feature (planned but never built)
-- ai_messages has FK to ai_sessions, so drop child first
DROP TABLE IF EXISTS ai_messages;
DROP TABLE IF EXISTS ai_sessions;

-- Feature flags (table exists but no feature flag system was implemented)
DROP TABLE IF EXISTS feature_flags;

-- Paddle reconciliation log (reconciliation uses job_execution_log instead)
DROP TABLE IF EXISTS reconciliation_log;

-- Account deletion tracking (never wired up)
DROP TABLE IF EXISTS account_deletion_log;

-- NOTE: user_icon_set_cache_state and user_theme_list_state are NOT dropped.
-- They are actively referenced at runtime by triggers (trg_theme_list_version,
-- trg_user_overrides_version) and functions (fn_get_icon_set_version,
-- fn_trigger_theme_list_version, fn_trigger_user_override_version).

-- ============================================================================
-- 4. Drop legacy _old tables (replaced by partitioned equivalents)
-- ============================================================================
-- transactions_old has FK to history_old, so drop child first.
-- history_old has FK to item_event_changes_old, so drop in order.

DROP TABLE IF EXISTS transactions_old;
DROP TABLE IF EXISTS history_old;
DROP TABLE IF EXISTS item_event_changes_old;
