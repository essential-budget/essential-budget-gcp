-- Migration: Database review fixes
--
-- Addresses findings from docs/core-platform/database/ review:
--   1. Drop 68 redundant/unjustified indexes on active tables
--   2. Drop 12 unused tables
--   3. Restrict audit table permissions to INSERT+SELECT only
--   4. Fix timestamp columns to use timestamptz
--   5. Switch all UUID v4 defaults to UUID v7
--   6. Add missing CHECK constraints (notifications, stats_aggregates, schedules)
--   7. Add missing FK on user_settings.last_selected_budget_id
--
-- All statements are idempotent.

-- =============================================================================
-- 0. RECREATE TABLES/FUNCTIONS THAT MIGRATION 026 SHOULD NOT HAVE DROPPED
-- =============================================================================
-- user_theme_list_state and user_icon_set_cache_state are used at runtime by
-- triggers and functions. If they were dropped by an earlier version of 026,
-- recreate them here (idempotent via IF NOT EXISTS / CREATE OR REPLACE).

CREATE TABLE IF NOT EXISTS user_theme_list_state (
    user_id uuid NOT NULL PRIMARY KEY,
    list_version integer DEFAULT 1,
    updated_at timestamptz DEFAULT now()
);
ALTER TABLE user_theme_list_state OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_theme_list_state TO db_app;

CREATE TABLE IF NOT EXISTS user_icon_set_cache_state (
    user_id uuid NOT NULL,
    icon_set_id uuid NOT NULL,
    overrides_version integer DEFAULT 0,
    overrides_updated_at timestamptz DEFAULT now(),
    PRIMARY KEY (user_id, icon_set_id)
);
ALTER TABLE user_icon_set_cache_state OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_icon_set_cache_state TO db_app;

-- Recreate functions that reference these tables
CREATE OR REPLACE FUNCTION fn_trigger_theme_list_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_user_id UUID;
BEGIN
  v_user_id := COALESCE(NEW.user_id, OLD.user_id);

  INSERT INTO user_theme_list_state (user_id, list_version, updated_at)
  VALUES (v_user_id, 1, NOW())
  ON CONFLICT (user_id)
  DO UPDATE SET
    list_version = user_theme_list_state.list_version + 1,
    updated_at = NOW();

  RETURN NULL;
END;
$$;
ALTER FUNCTION fn_trigger_theme_list_version() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_theme_list_version() TO db_app;

CREATE OR REPLACE FUNCTION fn_trigger_user_override_version() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_icon_set_id UUID;
  v_user_id UUID;
BEGIN
  v_icon_set_id := COALESCE(NEW.icon_set_id, OLD.icon_set_id);
  v_user_id := COALESCE(NEW.user_id, OLD.user_id);

  INSERT INTO user_icon_set_cache_state (user_id, icon_set_id, overrides_version, overrides_updated_at)
  VALUES (v_user_id, v_icon_set_id, 1, NOW())
  ON CONFLICT (user_id, icon_set_id)
  DO UPDATE SET
    overrides_version = user_icon_set_cache_state.overrides_version + 1,
    overrides_updated_at = NOW();

  RETURN NULL;
END;
$$;
ALTER FUNCTION fn_trigger_user_override_version() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_user_override_version() TO db_app;

CREATE OR REPLACE FUNCTION fn_get_icon_set_version(p_user_id uuid, p_icon_set_id uuid)
RETURNS TABLE(base_version integer, user_version integer, cache_key text)
    LANGUAGE plpgsql STABLE
    AS $$
DECLARE
  v_base_version INTEGER;
  v_user_version INTEGER;
BEGIN
  SELECT version INTO v_base_version
  FROM icon_sets WHERE id = p_icon_set_id;

  SELECT COALESCE(overrides_version, 0) INTO v_user_version
  FROM user_icon_set_cache_state
  WHERE user_id = p_user_id AND icon_set_id = p_icon_set_id;

  v_user_version := COALESCE(v_user_version, 0);

  RETURN QUERY SELECT
    v_base_version,
    v_user_version,
    p_icon_set_id || ':' || v_base_version || ':' || v_user_version;
END;
$$;
ALTER FUNCTION fn_get_icon_set_version(uuid, uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_icon_set_version(uuid, uuid) TO db_app;

-- Recreate triggers (DROP IF EXISTS + CREATE ensures idempotency)
DROP TRIGGER IF EXISTS trg_theme_list_version ON user_themes;
CREATE TRIGGER trg_theme_list_version
  AFTER INSERT OR DELETE ON user_themes
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_theme_list_version();

DROP TRIGGER IF EXISTS trg_user_overrides_version ON user_icon_overrides;
CREATE TRIGGER trg_user_overrides_version
  AFTER INSERT OR DELETE OR UPDATE ON user_icon_overrides
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_user_override_version();

-- =============================================================================
-- 1. DROP REDUNDANT INDEXES (18)
-- =============================================================================

DROP INDEX IF EXISTS idx_accounts_budget_id;
DROP INDEX IF EXISTS idx_ai_usage_endpoint;
DROP INDEX IF EXISTS idx_ai_usage_user_id;
DROP INDEX IF EXISTS idx_budget_access_budget_id;
DROP INDEX IF EXISTS idx_budget_access_user_id;
DROP INDEX IF EXISTS idx_budget_update_notifications_lookup;
DROP INDEX IF EXISTS idx_users_firebase_uid;
DROP INDEX IF EXISTS idx_user_consent_user_id;
DROP INDEX IF EXISTS idx_credit_packs_transaction_id;
DROP INDEX IF EXISTS idx_items_transfer_to_account;
DROP INDEX IF EXISTS idx_tx_hashes_item_id;
DROP INDEX IF EXISTS idx_schedule_deleted_positions_schedule;
DROP INDEX IF EXISTS idx_schedule_resolved_positions_schedule;
DROP INDEX IF EXISTS idx_icon_set_bookmarks_user_id;
DROP INDEX IF EXISTS idx_theme_bookmarks_user_id;
DROP INDEX IF EXISTS idx_attestations_id;
DROP INDEX IF EXISTS idx_job_execution_log_job_name;
DROP INDEX IF EXISTS idx_public_budget_users_budget;

-- =============================================================================
-- 2. DROP UNJUSTIFIED INDEXES (50)
-- =============================================================================

DROP INDEX IF EXISTS idx_accounts_type;
DROP INDEX IF EXISTS idx_ai_usage_cache_hit;
DROP INDEX IF EXISTS idx_ai_usage_cache_key;
DROP INDEX IF EXISTS idx_ai_usage_model;
DROP INDEX IF EXISTS idx_budgets_access_type;
DROP INDEX IF EXISTS idx_budgets_created_desc;
DROP INDEX IF EXISTS idx_budgets_plaid_data_present;
DROP INDEX IF EXISTS idx_budgets_shared;
DROP INDEX IF EXISTS idx_blocked_users_blocked_id;
DROP INDEX IF EXISTS idx_categories_budget_type;
DROP INDEX IF EXISTS idx_items_track;
DROP INDEX IF EXISTS idx_changes_active_pay_date;
DROP INDEX IF EXISTS idx_schedules_one_time;
DROP INDEX IF EXISTS idx_schedules_start_date;
DROP INDEX IF EXISTS idx_history_part_budget_created_asc;
DROP INDEX IF EXISTS idx_history_pay_on_date;
DROP INDEX IF EXISTS idx_tx_active_date;
DROP INDEX IF EXISTS idx_tx_active_hash;
DROP INDEX IF EXISTS idx_tx_archived_budget_date;
DROP INDEX IF EXISTS idx_tx_archived_hash;
DROP INDEX IF EXISTS idx_tx_archived_item_pos;
DROP INDEX IF EXISTS idx_users_email;
DROP INDEX IF EXISTS idx_users_created_desc;
DROP INDEX IF EXISTS idx_users_signup_country;
DROP INDEX IF EXISTS idx_user_behavior_event_category;
DROP INDEX IF EXISTS idx_user_behavior_session;
DROP INDEX IF EXISTS idx_subscriptions_status;
DROP INDEX IF EXISTS idx_subscriptions_customer_id;
DROP INDEX IF EXISTS idx_subscriptions_subscription_id;
DROP INDEX IF EXISTS idx_subscriptions_transaction_id;
DROP INDEX IF EXISTS idx_subscriptions_expires_at;
DROP INDEX IF EXISTS idx_icon_sets_download_count;
DROP INDEX IF EXISTS idx_user_themes_download_count;
DROP INDEX IF EXISTS idx_icon_set_items_category;
DROP INDEX IF EXISTS idx_icon_set_items_creator_user_id;
DROP INDEX IF EXISTS idx_icon_set_items_tags;
DROP INDEX IF EXISTS idx_attestations_created_at;
DROP INDEX IF EXISTS idx_attestations_firebase_uid;
DROP INDEX IF EXISTS idx_attestations_ip_country;
DROP INDEX IF EXISTS idx_attestations_user_id;
DROP INDEX IF EXISTS idx_audit_logs_correlation_id;
DROP INDEX IF EXISTS idx_frontend_errors_error_name;
DROP INDEX IF EXISTS idx_frontend_errors_user_id;
DROP INDEX IF EXISTS idx_google_fonts_category;
DROP INDEX IF EXISTS idx_public_budget_users_subscribed;
DROP INDEX IF EXISTS idx_financial_audit_created_at;
DROP INDEX IF EXISTS idx_financial_audit_event_type;
DROP INDEX IF EXISTS idx_ugc_consent_log_user_id;
DROP INDEX IF EXISTS idx_ugc_consent_log_accepted_at;
DROP INDEX IF EXISTS idx_amazon_categories_enabled;

-- =============================================================================
-- 3. DROP 10 UNUSED TABLES
-- =============================================================================

DROP TABLE IF EXISTS account_deletion_log CASCADE;
DROP TABLE IF EXISTS affiliate_analytics CASCADE;
DROP TABLE IF EXISTS affiliates CASCADE;
DROP TABLE IF EXISTS ai_messages CASCADE;
DROP TABLE IF EXISTS ai_sessions CASCADE;
DROP TABLE IF EXISTS feature_flags CASCADE;
DROP TABLE IF EXISTS reconciliation_log CASCADE;
-- NOTE: user_icon_set_cache_state and user_theme_list_state are NOT dropped
-- (actively used by triggers and functions — see section 0 above)
DROP TABLE IF EXISTS history_old CASCADE;
DROP TABLE IF EXISTS item_event_changes_old CASCADE;
DROP TABLE IF EXISTS transactions_old CASCADE;

-- =============================================================================
-- 4. RESTRICT AUDIT TABLE PERMISSIONS (append-only)
-- =============================================================================

REVOKE UPDATE, DELETE ON audit_logs FROM db_app;
REVOKE UPDATE, DELETE ON budget_access_audit_log FROM db_app;
REVOKE UPDATE, DELETE ON financial_audit_log FROM db_app;

-- =============================================================================
-- 5. FIX TIMESTAMP COLUMNS → timestamptz
-- =============================================================================

DO $$
BEGIN
  -- attestations.created_at
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'attestations' AND column_name = 'created_at'
      AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE attestations ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC';
  END IF;

  -- index_performance_baseline.measured_at
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'index_performance_baseline' AND column_name = 'measured_at'
      AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE index_performance_baseline ALTER COLUMN measured_at TYPE timestamptz USING measured_at AT TIME ZONE 'UTC';
  END IF;

  -- user_consent.created_at
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_consent' AND column_name = 'created_at'
      AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE user_consent ALTER COLUMN created_at TYPE timestamptz USING created_at AT TIME ZONE 'UTC';
  END IF;

  -- user_consent.updated_at
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_consent' AND column_name = 'updated_at'
      AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE user_consent ALTER COLUMN updated_at TYPE timestamptz USING updated_at AT TIME ZONE 'UTC';
  END IF;
END $$;

-- =============================================================================
-- 6. SWITCH UUID v4 DEFAULTS TO UUID v7
-- =============================================================================

-- PostgreSQL 18 has native uuidv7(). Fall back to extension if needed.
DO $$
BEGIN
  -- Test if uuidv7() is available natively
  PERFORM uuidv7();
EXCEPTION WHEN undefined_function THEN
  -- Not built-in; install extension
  CREATE EXTENSION IF NOT EXISTS pg_uuidv7;
END $$;

-- Dynamically alter all columns that still use uuid_generate_v4() or gen_random_uuid()
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT c.table_schema, c.table_name, c.column_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.data_type = 'uuid'
      AND (
        c.column_default LIKE '%uuid_generate_v4()%'
        OR c.column_default LIKE '%gen_random_uuid()%'
      )
      -- Only alter base tables, not views
      AND t.table_type = 'BASE TABLE'
    ORDER BY c.table_name, c.column_name
  LOOP
    EXECUTE format(
      'ALTER TABLE %I.%I ALTER COLUMN %I SET DEFAULT uuidv7()',
      r.table_schema, r.table_name, r.column_name
    );
  END LOOP;
END $$;

-- =============================================================================
-- 7. ADD MISSING CHECK CONSTRAINTS
-- =============================================================================

-- notifications.type — valid notification types (excludes 'app_update' which is client-side only)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'notifications_type_check'
  ) THEN
    ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
      CHECK (type IN ('budget_invite', 'budget_updated', 'access_changed', 'access_revoked',
                      'budget_deleted', 'user_left', 'owner_demoted', 'theme_published',
                      'icon_set_published', 'system'));
  END IF;
END $$;

-- stats_aggregates.period_type
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stats_aggregates_period_type_check'
  ) THEN
    ALTER TABLE stats_aggregates ADD CONSTRAINT stats_aggregates_period_type_check
      CHECK (period_type IN ('hourly', 'daily', 'weekly', 'monthly'));
  END IF;
END $$;

-- stats_aggregates.metric_type
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'stats_aggregates_metric_type_check'
  ) THEN
    ALTER TABLE stats_aggregates ADD CONSTRAINT stats_aggregates_metric_type_check
      CHECK (metric_type IN ('user_login', 'user_signup', 'budget_created', 'budget_accessed',
                             'mau', 'mab', 'backend_error'));
  END IF;
END $$;

-- schedules.interval_every >= 1 (when set)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'schedules_interval_every_check'
  ) THEN
    ALTER TABLE schedules ADD CONSTRAINT schedules_interval_every_check
      CHECK (interval_every IS NULL OR interval_every >= 1);
  END IF;
END $$;

-- NOTE: schedules_date_consistency_check was considered here but removed.
-- The application layer does not enforce strict date/repeating consistency
-- at insert time (dates are optional and set lazily), so a CHECK constraint
-- would reject valid API payloads.

-- =============================================================================
-- 8. ADD MISSING FK ON user_settings.last_selected_budget_id
-- =============================================================================

-- Clean up orphaned references before adding the FK constraint
UPDATE user_settings us
SET last_selected_budget_id = NULL
WHERE us.last_selected_budget_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM budgets b WHERE b.id = us.last_selected_budget_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_settings_last_selected_budget_id_fkey'
  ) THEN
    ALTER TABLE user_settings
      ADD CONSTRAINT user_settings_last_selected_budget_id_fkey
      FOREIGN KEY (last_selected_budget_id) REFERENCES budgets(id) ON DELETE SET NULL;
  END IF;
END $$;
