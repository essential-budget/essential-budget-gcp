-- ============================================================================
-- SHARED INFRASTRUCTURE MIGRATION
-- ============================================================================
-- This migration contains all database objects for core application infrastructure:
-- - User management (authentication, settings, preferences)
-- - Geo-blocking and GDPR compliance (attestations)
-- - Subscriptions and payment tracking
-- - Manual premium override
-- - AI sessions and token usage tracking
-- - Audit logging and compliance
-- - Row-level security policies
--
-- Main features (budgets, receipts, shopping lists) are in separate migrations:
-- - 002_budget_feature.sql

-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================================================
-- CORE TABLES
-- ============================================================================

-- Users table
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  firebase_uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  display_name TEXT,
  provider TEXT,
  locale TEXT DEFAULT 'en-US',
  photo_url TEXT,
  last_login TIMESTAMPTZ,

  -- Manual premium override (from migration 003)
  manual_premium_override BOOLEAN DEFAULT false,
  manual_premium_reason TEXT,
  manual_premium_set_at TIMESTAMPTZ,
  manual_premium_set_by TEXT,

  -- Geo-blocking and compliance tracking
  signup_country CHAR(2),
  signup_ip_address INET,
  attested_us_resident BOOLEAN DEFAULT false,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_firebase_uid ON users(firebase_uid);
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_created_desc ON users(created_at DESC);
CREATE INDEX idx_users_manual_premium_override ON users(manual_premium_override) WHERE manual_premium_override = true;
CREATE INDEX idx_users_signup_country ON users(signup_country);

-- Comments for manual premium override
COMMENT ON COLUMN users.manual_premium_override IS 'When true, user has premium access regardless of Stripe status. Used for manual grants by admins.';
COMMENT ON COLUMN users.manual_premium_reason IS 'Why premium was manually granted (e.g., "Testing", "Support ticket #123", "Team member")';
COMMENT ON COLUMN users.manual_premium_set_at IS 'When the manual premium override was set';
COMMENT ON COLUMN users.manual_premium_set_by IS 'Who set the manual override (admin email or system)';

-- Comments for geo-blocking fields
COMMENT ON COLUMN users.signup_country IS 'ISO 3166-1 alpha-2 country code where user signed up (e.g., US, DE). Used to allow US residents to access app while traveling.';
COMMENT ON COLUMN users.signup_ip_address IS 'IP address at signup time. Stored for audit/security purposes.';
COMMENT ON COLUMN users.attested_us_resident IS 'Whether user explicitly attested to being a US resident during signup.';

-- Email preferences (normalized from User.emlPref)
CREATE TABLE email_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  opt_out_all BOOLEAN DEFAULT false,
  opt_out_service_updates BOOLEAN DEFAULT false,
  opt_out_features BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- User settings (normalized from Settings interface)
CREATE TABLE user_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_selected_budget_id UUID,
  planner_header_type INTEGER DEFAULT 0 CHECK (planner_header_type BETWEEN 0 AND 5),
  max_events_per_day INTEGER DEFAULT 5 CHECK (max_events_per_day > 0 OR max_events_per_day IS NULL),
  timezone TEXT DEFAULT 'UTC',
  ai_enabled BOOLEAN DEFAULT true,
  ai_reasoning_level TEXT DEFAULT 'low' CHECK (ai_reasoning_level IN ('minimal', 'low', 'medium', 'high')),
  use_integrated_ai BOOLEAN DEFAULT true,
  dismiss_history_limit_warning BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON COLUMN user_settings.max_events_per_day IS 'Maximum number of events to display per day in calendar month view (NULL = show all)';
COMMENT ON COLUMN user_settings.dismiss_history_limit_warning IS 'When true, user has permanently dismissed the history limit warning modal (free tier only)';

-- Subscriptions table
CREATE TABLE subscriptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free', 'premium', 'trial', 'active', 'canceled', 'past_due', 'paused')),
  tier TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'basic', 'premium', 'enterprise')),
  source TEXT CHECK (source IN ('stripe', 'google_play', 'app_store')),
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  cancel_at TIMESTAMPTZ,
  canceled_at TIMESTAMPTZ,
  trial_start TIMESTAMPTZ,
  trial_end TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT one_subscription_per_user UNIQUE (user_id)
);

CREATE INDEX idx_subscriptions_user_id ON subscriptions(user_id);
CREATE INDEX idx_subscriptions_stripe_customer_id ON subscriptions(stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;
CREATE INDEX idx_subscriptions_status ON subscriptions(status);
CREATE INDEX idx_subscriptions_expires_at ON subscriptions(expires_at) WHERE expires_at IS NOT NULL;

-- ============================================================================
-- ATTESTATIONS TABLE (GEO-BLOCKING COMPLIANCE)
-- ============================================================================

-- Attestations table stores records of users attesting to US residency
-- This provides legal protection for GDPR compliance by proving users
-- claimed US residency before we processed their data
CREATE TABLE attestations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attestation_id UUID NOT NULL UNIQUE, -- Client-generated ID from localStorage
  ip_address INET NOT NULL,
  ip_country CHAR(2) NOT NULL,
  ip_region TEXT,
  ip_city TEXT,
  checkbox_text TEXT NOT NULL, -- Exact text of attestation for legal record
  created_at TIMESTAMP DEFAULT NOW(),

  -- Fields filled in after authentication attempt
  resulted_in_signup BOOLEAN DEFAULT NULL, -- NULL = pending, true/false after auth
  firebase_uid TEXT, -- Filled in after auth attempt
  user_id UUID REFERENCES users(id) ON DELETE SET NULL, -- Filled in if signup succeeded
  existing_user BOOLEAN, -- Was this user already in database?
  rejection_reason TEXT, -- If rejected, why?

  -- Metadata
  user_agent TEXT,

  CONSTRAINT valid_result CHECK (
    resulted_in_signup IS NULL OR
    (resulted_in_signup = true AND user_id IS NOT NULL) OR
    (resulted_in_signup = false AND rejection_reason IS NOT NULL)
  )
);

-- Indexes for attestations table
CREATE INDEX idx_attestations_id ON attestations(attestation_id);
CREATE INDEX idx_attestations_firebase_uid ON attestations(firebase_uid);
CREATE INDEX idx_attestations_user_id ON attestations(user_id);
CREATE INDEX idx_attestations_created_at ON attestations(created_at);
CREATE INDEX idx_attestations_ip_country ON attestations(ip_country);

-- Comments for documentation
COMMENT ON TABLE attestations IS 'Records of users attesting to US residency. Provides legal protection for GDPR compliance by proving users claimed US residency before data processing.';
COMMENT ON COLUMN attestations.attestation_id IS 'Client-generated UUID stored in localStorage before authentication. Used to match attestation to user after Google Auth.';
COMMENT ON COLUMN attestations.checkbox_text IS 'Exact text of the attestation checkbox. Stored for legal evidence in case of regulatory inquiry.';
COMMENT ON COLUMN attestations.resulted_in_signup IS 'NULL=pending (attestation made but auth not attempted yet), true=signup succeeded, false=signup rejected.';
COMMENT ON COLUMN attestations.rejection_reason IS 'Why signup was rejected (e.g., "Non-US IP for new signup", "Missing attestation").';

-- ============================================================================
-- AI SESSIONS AND TOKEN USAGE TABLES
-- ============================================================================

-- AI Sessions table for managing chat sessions
CREATE TABLE ai_sessions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'expired')),
  tokens_used INTEGER NOT NULL DEFAULT 0,

  -- Metadata for the session
  reasoning_level VARCHAR(50),
  provider VARCHAR(50),
  model VARCHAR(100),

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for AI sessions
CREATE INDEX idx_ai_sessions_user_id ON ai_sessions(user_id);
CREATE INDEX idx_ai_sessions_status ON ai_sessions(status);
CREATE INDEX idx_ai_sessions_created_at ON ai_sessions(created_at DESC);
CREATE INDEX idx_ai_sessions_user_status ON ai_sessions(user_id, status);

-- AI Messages within sessions
CREATE TABLE ai_messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  session_id UUID NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
  role VARCHAR(20) NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  tokens INTEGER,
  sequence_number INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for AI messages
CREATE INDEX idx_ai_messages_session_id ON ai_messages(session_id);
CREATE INDEX idx_ai_messages_sequence ON ai_messages(session_id, sequence_number);

-- ============================================================================
-- AI USAGE TRACKING
-- Track token usage, costs, and enforce monthly limits per user
-- ============================================================================

-- AI usage tracking table
CREATE TABLE ai_usage (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Request details
  endpoint TEXT NOT NULL, -- e.g., 'budget-create', 'transaction-match'
  model TEXT NOT NULL, -- e.g., 'gemini-2.0-flash-exp', 'gemini-1.5-pro'
  reasoning_level TEXT CHECK (reasoning_level IN ('minimal', 'low', 'medium', 'high')),

  -- Token metrics
  prompt_tokens INTEGER NOT NULL,
  completion_tokens INTEGER NOT NULL,
  total_tokens INTEGER NOT NULL,

  -- Performance metrics
  response_time_ms INTEGER NOT NULL,

  -- Cost tracking (in USD cents to avoid floating point issues)
  prompt_cost_cents INTEGER NOT NULL,
  completion_cost_cents INTEGER NOT NULL,
  total_cost_cents INTEGER NOT NULL,

  -- Additional context
  request_id TEXT, -- Internal request ID generated for this AI call
  correlation_id TEXT, -- Correlation ID from X-Correlation-ID HTTP header for distributed tracing
  error TEXT, -- If the request failed
  metadata JSONB, -- Additional data like temperature, etc.

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for efficient querying
CREATE INDEX idx_ai_usage_user_id ON ai_usage(user_id);
CREATE INDEX idx_ai_usage_created_at ON ai_usage(created_at DESC);
-- Use a simpler index without date_trunc function
CREATE INDEX idx_ai_usage_user_created ON ai_usage(user_id, created_at);
CREATE INDEX idx_ai_usage_endpoint ON ai_usage(endpoint);
CREATE INDEX idx_ai_usage_model ON ai_usage(model);

-- Monthly aggregated view for quick limit checking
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

-- Index for fast lookups
CREATE UNIQUE INDEX idx_ai_usage_monthly_user_month ON ai_usage_monthly(user_id, month);

-- Function to refresh the materialized view (call this periodically or after inserts)
CREATE OR REPLACE FUNCTION fn_refresh_ai_usage_monthly()
RETURNS void AS $$
BEGIN
  REFRESH MATERIALIZED VIEW CONCURRENTLY ai_usage_monthly;
END;
$$ LANGUAGE plpgsql;

-- Function to get current month's usage for a user
CREATE OR REPLACE FUNCTION fn_get_user_monthly_ai_usage(p_user_id UUID)
RETURNS TABLE (
  total_tokens BIGINT,
  prompt_tokens BIGINT,
  completion_tokens BIGINT,
  total_requests INTEGER,
  total_cost_cents BIGINT,
  prompt_cost_cents BIGINT,
  completion_cost_cents BIGINT,
  last_request_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    COALESCE(SUM(au.total_tokens), 0)::BIGINT AS total_tokens,
    COALESCE(SUM(au.prompt_tokens), 0)::BIGINT AS prompt_tokens,
    COALESCE(SUM(au.completion_tokens), 0)::BIGINT AS completion_tokens,
    COALESCE(COUNT(*)::INTEGER, 0) AS total_requests,
    COALESCE(SUM(au.total_cost_cents), 0)::BIGINT AS total_cost_cents,
    COALESCE(SUM(au.prompt_cost_cents), 0)::BIGINT AS prompt_cost_cents,
    COALESCE(SUM(au.completion_cost_cents), 0)::BIGINT AS completion_cost_cents,
    MAX(au.created_at) AS last_request_at
  FROM ai_usage au
  WHERE au.user_id = p_user_id
    AND au.created_at >= date_trunc('month', CURRENT_TIMESTAMP)
    AND au.created_at < date_trunc('month', CURRENT_TIMESTAMP) + INTERVAL '1 month';
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- Update trigger for updated_at columns
CREATE OR REPLACE FUNCTION fn_trigger_update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply update triggers
CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_email_preferences_updated_at BEFORE UPDATE ON email_preferences
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_user_settings_updated_at BEFORE UPDATE ON user_settings
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_subscriptions_updated_at BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_ai_sessions_updated_at BEFORE UPDATE ON ai_sessions
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Function to expire old AI sessions (can be called periodically)
CREATE OR REPLACE FUNCTION fn_expire_old_ai_sessions(cutoff_timestamp TIMESTAMPTZ)
RETURNS INTEGER AS $$
DECLARE
  expired_count INTEGER;
BEGIN
  UPDATE ai_sessions
  SET status = 'expired', updated_at = NOW()
  WHERE status = 'active'
    AND updated_at < cutoff_timestamp;

  GET DIAGNOSTICS expired_count = ROW_COUNT;
  RETURN expired_count;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- AUDIT LOGGING TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,

  -- Action details
  action VARCHAR(100) NOT NULL,  -- e.g. 'budget_import', 'budget_export', 'data_export'
  resource VARCHAR(50),          -- e.g. 'budget', 'user_data', 'account'
  resource_id UUID,               -- ID of the resource being acted upon
  details TEXT,                   -- Human-readable description of what happened

  -- Request context
  ip_address VARCHAR(45),        -- IPv4 or IPv6 address
  user_agent TEXT,                -- Browser/client user agent
  correlation_id VARCHAR(50),     -- For tracing related operations

  -- Result
  success BOOLEAN DEFAULT true,
  error_message TEXT,             -- If the action failed

  -- Metadata
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB                  -- Additional structured data
);

-- Indexes for audit logs
CREATE INDEX idx_audit_logs_user_id ON audit_logs(user_id);
CREATE INDEX idx_audit_logs_created_at ON audit_logs(created_at DESC);
CREATE INDEX idx_audit_logs_action ON audit_logs(action);
CREATE INDEX idx_audit_logs_resource ON audit_logs(resource, resource_id);
CREATE INDEX idx_audit_logs_correlation_id ON audit_logs(correlation_id);

-- ============================================================================
-- LEGAL COMPLIANCE TABLES
-- ============================================================================

-- User consent tracking
CREATE TABLE IF NOT EXISTS user_consent (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  analytics_consent BOOLEAN DEFAULT false,
  marketing_consent BOOLEAN DEFAULT false,
  data_sharing_consent BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_user_consent_user_id ON user_consent(user_id);

-- Rate limiting tracking
CREATE TABLE IF NOT EXISTS rate_limit_log (
  id SERIAL PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  operation VARCHAR(100) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_rate_limit_user_operation ON rate_limit_log(user_id, operation);
CREATE INDEX IF NOT EXISTS idx_rate_limit_created_at ON rate_limit_log(created_at DESC);

-- Feature flags for gradual rollouts and A/B testing
CREATE TABLE IF NOT EXISTS feature_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  feature_name VARCHAR(100) NOT NULL,
  user_id UUID REFERENCES users(id) ON DELETE CASCADE, -- NULL for global features
  enabled BOOLEAN DEFAULT false,
  metadata JSONB,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(feature_name, user_id)
);

CREATE INDEX IF NOT EXISTS idx_feature_flags_user_id ON feature_flags(user_id);
CREATE INDEX IF NOT EXISTS idx_feature_flags_feature_name ON feature_flags(feature_name);

-- Triggers for updated_at
CREATE TRIGGER update_user_consent_updated_at
  BEFORE UPDATE ON user_consent
  FOR EACH ROW
  EXECUTE FUNCTION fn_trigger_update_updated_at();

CREATE TRIGGER update_feature_flags_updated_at
  BEFORE UPDATE ON feature_flags
  FOR EACH ROW
  EXECUTE FUNCTION fn_trigger_update_updated_at();

-- ============================================================================
-- PERFORMANCE INDEXES
-- ============================================================================

-- Enable pg_stat_statements for query analysis (if not already enabled)
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- User Email Lookup (Case-Insensitive)
-- Critical path: User authentication happens on every request
CREATE INDEX IF NOT EXISTS idx_users_email_lower
ON users(LOWER(email));

-- Performance baseline table for monitoring
CREATE TABLE IF NOT EXISTS index_performance_baseline (
  measured_at TIMESTAMP DEFAULT NOW(),
  query_fingerprint TEXT,
  calls BIGINT,
  mean_exec_time FLOAT,
  total_exec_time FLOAT,
  PRIMARY KEY (measured_at, query_fingerprint)
);

-- ============================================================================
-- UTILITY FUNCTIONS FOR REUSABLE SQL LOGIC
-- ============================================================================
-- These functions provide simple, reusable logic that stored procedures can call.
-- Functions are for calculations and transformations, not complex business logic.

-- ============================================================================
-- LEGAL COMPLIANCE FUNCTIONS
-- ============================================================================

-- Clean up old rate limit logs (older than 7 days)
CREATE OR REPLACE FUNCTION fn_cleanup_old_rate_limits()
RETURNS void AS $$
BEGIN
  DELETE FROM rate_limit_log
  WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '7 days';
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- MANUAL PREMIUM OVERRIDE FUNCTIONS (from migration 003)
-- ============================================================================

-- Function to grant manual premium access
CREATE OR REPLACE FUNCTION fn_grant_manual_premium(
  p_user_email TEXT,
  p_reason TEXT,
  p_set_by TEXT
)
RETURNS TABLE(
  user_id UUID,
  email TEXT,
  previous_status TEXT,
  new_status TEXT,
  message TEXT
) AS $$
DECLARE
  v_user_id UUID;
  v_had_override BOOLEAN;
BEGIN
  -- Get user ID and current override status from email
  SELECT users.id, users.manual_premium_override
  INTO v_user_id, v_had_override
  FROM users
  WHERE users.email = p_user_email;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User not found with email: %', p_user_email;
  END IF;

  -- Update user with manual premium override
  UPDATE users
  SET
    manual_premium_override = true,
    manual_premium_reason = p_reason,
    manual_premium_set_at = NOW(),
    manual_premium_set_by = p_set_by,
    updated_at = NOW()
  WHERE users.id = v_user_id;

  -- Return result
  RETURN QUERY
  SELECT
    v_user_id,
    p_user_email,
    CASE WHEN v_had_override THEN 'manual_premium' ELSE 'normal' END::TEXT,
    'manual_premium'::TEXT,
    'Premium access granted successfully'::TEXT;
END;
$$ LANGUAGE plpgsql;

-- Function to revoke manual premium access
CREATE OR REPLACE FUNCTION fn_revoke_manual_premium(
  p_user_email TEXT
)
RETURNS TABLE(
  user_id UUID,
  email TEXT,
  message TEXT
) AS $$
DECLARE
  v_user_id UUID;
BEGIN
  -- Get user ID from email
  SELECT users.id INTO v_user_id
  FROM users
  WHERE users.email = p_user_email;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User not found with email: %', p_user_email;
  END IF;

  -- Update user to remove manual override
  UPDATE users
  SET
    manual_premium_override = false,
    manual_premium_reason = NULL,
    manual_premium_set_at = NULL,
    manual_premium_set_by = NULL,
    updated_at = NOW()
  WHERE users.id = v_user_id;

  -- Return result
  RETURN QUERY
  SELECT
    v_user_id,
    p_user_email,
    'Manual premium access revoked'::TEXT;
END;
$$ LANGUAGE plpgsql;

-- Function to list all manually granted premium users
CREATE OR REPLACE FUNCTION fn_list_manual_premium_users()
RETURNS TABLE(
  user_id UUID,
  email TEXT,
  has_stripe_subscription BOOLEAN,
  reason TEXT,
  granted_at TIMESTAMPTZ,
  granted_by TEXT
) AS $$
BEGIN
  RETURN QUERY
  SELECT
    u.id,
    u.email,
    EXISTS(
      SELECT 1 FROM subscriptions s
      WHERE s.user_id = u.id
        AND s.stripe_subscription_id IS NOT NULL
        AND s.status IN ('active', 'premium')
    ) as has_stripe_subscription,
    u.manual_premium_reason,
    u.manual_premium_set_at,
    u.manual_premium_set_by
  FROM users u
  WHERE u.manual_premium_override = true
  ORDER BY u.manual_premium_set_at DESC;
END;
$$ LANGUAGE plpgsql;

-- Helper function to check if user has premium access (manual or subscription)
CREATE OR REPLACE FUNCTION fn_user_has_premium(
  p_user_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
  v_has_premium BOOLEAN;
BEGIN
  -- Check if user has manual override OR active subscription
  SELECT (
    u.manual_premium_override = true
    OR
    EXISTS(
      SELECT 1 FROM subscriptions s
      WHERE s.user_id = p_user_id
        AND s.status IN ('active', 'premium', 'trial')
        AND s.tier IN ('premium', 'enterprise')
    )
  ) INTO v_has_premium
  FROM users u
  WHERE u.id = p_user_id;

  RETURN COALESCE(v_has_premium, false);
END;
$$ LANGUAGE plpgsql;

-- Add audit log entry for manual override changes
-- (Uses existing audit_logs table)
CREATE OR REPLACE FUNCTION fn_audit_manual_premium_override()
RETURNS TRIGGER AS $$
BEGIN
  -- Only log when manual_premium_override changes
  IF (TG_OP = 'UPDATE' AND OLD.manual_premium_override != NEW.manual_premium_override) THEN
    INSERT INTO audit_logs (
      user_id,
      action,
      resource,
      resource_id,
      details,
      correlation_id,
      success,
      metadata
    ) VALUES (
      NEW.id,
      CASE WHEN NEW.manual_premium_override THEN 'grant_manual_premium' ELSE 'revoke_manual_premium' END,
      'user',
      NEW.id,
      CASE
        WHEN NEW.manual_premium_override THEN
          format('Premium manually granted. Reason: %s', NEW.manual_premium_reason)
        ELSE
          'Manual premium access revoked'
      END,
      NULL,
      true,
      jsonb_build_object(
        'manual_premium_override', NEW.manual_premium_override,
        'set_by', NEW.manual_premium_set_by,
        'reason', NEW.manual_premium_reason
      )
    );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger for audit logging
DROP TRIGGER IF EXISTS audit_manual_premium_override_changes ON users;
CREATE TRIGGER audit_manual_premium_override_changes
  AFTER UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION fn_audit_manual_premium_override();

-- ============================================================================
-- USER MANAGEMENT FUNCTIONS
-- ============================================================================

-- Create a new user with settings and preferences
CREATE OR REPLACE FUNCTION fn_create_user(
  p_firebase_uid TEXT,
  p_email TEXT,
  p_display_name TEXT,
  p_provider TEXT,
  p_locale TEXT,
  p_timezone TEXT,
  p_photo_url TEXT,
  p_email_preferences TEXT,
  p_ai_preferences TEXT,
  -- Geo-blocking parameters (optional for backward compatibility)
  p_signup_country CHAR(2) DEFAULT 'US',
  p_signup_ip_address INET DEFAULT NULL,
  p_attested_us_resident BOOLEAN DEFAULT true
)
RETURNS TABLE(p_user_id UUID) AS $$
DECLARE
  v_user_id UUID;
  v_email_prefs JSONB;
  v_existing_user_id UUID;
BEGIN
  -- Check if user already exists with this firebase_uid
  SELECT id INTO v_existing_user_id
  FROM users
  WHERE firebase_uid = p_firebase_uid;

  -- If user exists, return their ID (idempotent behavior)
  IF v_existing_user_id IS NOT NULL THEN
    RETURN QUERY SELECT v_existing_user_id;
    RETURN;
  END IF;

  -- Generate new user ID
  v_user_id := uuid_generate_v4();

  -- Insert user with geo-blocking fields
  INSERT INTO users (
    id, firebase_uid, email, display_name, provider, locale, photo_url,
    signup_country, signup_ip_address, attested_us_resident
  ) VALUES (
    v_user_id, p_firebase_uid, p_email, p_display_name, p_provider, p_locale, p_photo_url,
    p_signup_country, p_signup_ip_address, p_attested_us_resident
  );

  -- Create user settings (with timezone and defaults)
  INSERT INTO user_settings (user_id, timezone)
  VALUES (v_user_id, COALESCE(p_timezone, 'UTC'));

  -- Create email preferences if provided
  IF p_email_preferences IS NOT NULL THEN
    v_email_prefs := p_email_preferences::JSONB;
    INSERT INTO email_preferences (
      user_id, opt_out_all, opt_out_service_updates, opt_out_features
    ) VALUES (
      v_user_id,
      COALESCE((v_email_prefs->>'optOut')::BOOLEAN, false),
      COALESCE((v_email_prefs->>'svcUpdates')::BOOLEAN, false),
      COALESCE((v_email_prefs->>'features')::BOOLEAN, false)
    );
  END IF;

  -- Return the user ID
  RETURN QUERY SELECT v_user_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================================================
-- VIEWS FOR READ OPERATIONS WITH FIELD MAPPINGS
-- ============================================================================
-- These views map PostgreSQL snake_case columns to frontend abbreviated camelCase fields.
-- All read operations should use these views to ensure consistent field names.

-- View for users with all related data and field mappings
-- Note: subscription is accessed via a separate endpoint
-- Note: emlPref and timezone are now in v_settings
CREATE OR REPLACE VIEW v_users AS
SELECT
  u.id AS id,
  u.firebase_uid AS firebase_uid,
  u.email AS eml,
  u.display_name AS nm,
  u.provider AS prv,
  u.locale AS loc,
  u.last_login AS "in",
  u.created_at AS up,
  u.signup_country AS signup_country,
  u.signup_ip_address AS signup_ip_address,
  u.attested_us_resident AS attested_us_resident

FROM users u;

-- View for settings with field mappings
CREATE OR REPLACE VIEW v_settings AS
SELECT
  us.user_id AS user_id,
  us.user_id AS id,
  us.last_selected_budget_id AS bgt,
  us.planner_header_type AS "plnHd",
  us.max_events_per_day AS "maxEvtDay",
  us.timezone AS tz,
  us.ai_enabled AS "aiEnabled",
  us.ai_reasoning_level AS "aiReasoningLevel",
  us.use_integrated_ai AS "useIntegratedAI",
  us.dismiss_history_limit_warning AS "dismissHistoryLimitWarning",

  -- Email preferences as nested object
  json_build_object(
    'optOut', ep.opt_out_all,
    'svcUpdates', ep.opt_out_service_updates,
    'features', ep.opt_out_features
  ) AS "emlPref"

FROM user_settings us
LEFT JOIN email_preferences ep ON us.user_id = ep.user_id;

-- ============================================================================
-- STORED PROCEDURES FOR WRITE OPERATIONS
-- ============================================================================
-- These procedures handle complex write operations with business logic.
-- They accept frontend field names as parameters and handle all related updates.

-- ============================================================================
-- USER PROCEDURES
-- ============================================================================

-- Update user and preferences
CREATE OR REPLACE FUNCTION fn_update_user(
  p_user_id UUID,
  p_display_name TEXT DEFAULT NULL,
  p_locale TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT NULL,
  p_email_preferences JSONB DEFAULT NULL,
  p_ai_preferences JSONB DEFAULT NULL,
  p_settings TEXT DEFAULT NULL  -- TEXT because repository passes JSON.stringify() result
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_ai_enabled BOOLEAN;
  v_reasoning_level TEXT;
  v_settings JSONB;
BEGIN
  -- Update user fields if provided (note: timezone moved to user_settings)
  IF p_display_name IS NOT NULL OR p_locale IS NOT NULL THEN
    UPDATE users
    SET
      display_name = COALESCE(p_display_name, display_name),
      locale = COALESCE(p_locale, locale),
      updated_at = NOW()
    WHERE id = p_user_id;
  END IF;

  -- Update email preferences
  IF p_email_preferences IS NOT NULL THEN
    INSERT INTO email_preferences (
      user_id, opt_out_all, opt_out_service_updates, opt_out_features
    ) VALUES (
      p_user_id,
      COALESCE((p_email_preferences->>'optOut')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'svcUpdates')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'features')::BOOLEAN, false)
    )
    ON CONFLICT (user_id) DO UPDATE SET
      opt_out_all = EXCLUDED.opt_out_all,
      opt_out_service_updates = EXCLUDED.opt_out_service_updates,
      opt_out_features = EXCLUDED.opt_out_features,
      updated_at = NOW();
  END IF;

  -- Extract ai settings from ai_preferences if provided (for backwards compatibility)
  IF p_ai_preferences IS NOT NULL THEN
    v_ai_enabled := COALESCE((p_ai_preferences->>'aiEnabled')::BOOLEAN, true);
    v_reasoning_level := COALESCE(p_ai_preferences->>'reasoningLevel', 'low');

    -- Update or insert user_settings with ai preferences
    INSERT INTO user_settings (user_id, ai_enabled, ai_reasoning_level)
    VALUES (p_user_id, v_ai_enabled, v_reasoning_level)
    ON CONFLICT (user_id) DO UPDATE SET
      ai_enabled = EXCLUDED.ai_enabled,
      ai_reasoning_level = EXCLUDED.ai_reasoning_level,
      updated_at = NOW();
  END IF;

  -- Update settings (partial updates supported)
  IF p_settings IS NOT NULL THEN
    -- Cast TEXT to JSONB
    v_settings := p_settings::JSONB;

    INSERT INTO user_settings (
      user_id, last_selected_budget_id, planner_header_type, max_events_per_day, timezone, ai_enabled, ai_reasoning_level, use_integrated_ai, dismiss_history_limit_warning
    ) VALUES (
      p_user_id,
      (v_settings->>'bgt')::UUID,
      (v_settings->>'plnHd')::INTEGER,
      (v_settings->>'maxEvtDay')::INTEGER,
      v_settings->>'tz',
      (v_settings->>'aiEnabled')::BOOLEAN,
      v_settings->>'aiReasoningLevel',
      (v_settings->>'useIntegratedAI')::BOOLEAN,
      (v_settings->>'dismissHistoryLimitWarning')::BOOLEAN
    )
    ON CONFLICT (user_id) DO UPDATE SET
      last_selected_budget_id = CASE WHEN v_settings ? 'bgt' THEN EXCLUDED.last_selected_budget_id ELSE user_settings.last_selected_budget_id END,
      planner_header_type = CASE WHEN v_settings ? 'plnHd' THEN EXCLUDED.planner_header_type ELSE user_settings.planner_header_type END,
      max_events_per_day = CASE WHEN v_settings ? 'maxEvtDay' THEN EXCLUDED.max_events_per_day ELSE user_settings.max_events_per_day END,
      timezone = CASE WHEN v_settings ? 'tz' THEN EXCLUDED.timezone ELSE user_settings.timezone END,
      ai_enabled = CASE WHEN v_settings ? 'aiEnabled' THEN EXCLUDED.ai_enabled ELSE user_settings.ai_enabled END,
      ai_reasoning_level = CASE WHEN v_settings ? 'aiReasoningLevel' THEN EXCLUDED.ai_reasoning_level ELSE user_settings.ai_reasoning_level END,
      use_integrated_ai = CASE WHEN v_settings ? 'useIntegratedAI' THEN EXCLUDED.use_integrated_ai ELSE user_settings.use_integrated_ai END,
      dismiss_history_limit_warning = CASE WHEN v_settings ? 'dismissHistoryLimitWarning' THEN EXCLUDED.dismiss_history_limit_warning ELSE user_settings.dismiss_history_limit_warning END,
      updated_at = NOW();
  END IF;
END;
$$;

-- Update user login timestamp and provider (called on each login)
-- Only updates: last_login, display_name (if changed), provider
CREATE OR REPLACE FUNCTION fn_update_user_login(
  p_user_id UUID,
  p_display_name TEXT DEFAULT NULL,
  p_provider TEXT DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE users
  SET
    last_login = NOW(),
    display_name = COALESCE(p_display_name, display_name),
    provider = COALESCE(p_provider, provider),
    updated_at = NOW()
  WHERE id = p_user_id;
END;
$$;

-- Delete user (hard delete with cascading)
CREATE OR REPLACE FUNCTION fn_delete_user(
  p_user_id UUID
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Hard delete (cascades to all related data via ON DELETE CASCADE)
  DELETE FROM users
  WHERE id = p_user_id;
END;
$$;

-- ============================================================================
-- ROW-LEVEL SECURITY POLICIES
-- ============================================================================
-- These policies ensure users can only access their own data at the database level.
-- RLS provides defense-in-depth security even if application-level checks fail.
--
-- User-scoped tables (users, settings, subscriptions, AI data) use simple ownership checks.
-- Feature-specific tables (budgets, receipts, shopping lists) have their own RLS policies
-- in their respective migration files.

-- ============================================================================
-- STEP 1: Helper Functions
-- ============================================================================

-- Create helper function to get current user ID from session variable
-- STABLE: Function result won't change within a transaction (allows query optimization)
CREATE OR REPLACE FUNCTION current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
  SELECT current_setting('app.user_id', true)::uuid;
$$;

-- ============================================================================
-- STEP 2: Enable RLS on All Tables
-- ============================================================================
-- FORCE ROW LEVEL SECURITY ensures policies apply even to table owners
-- (critical for integration tests and preventing security bypasses)

-- User-scoped tables (simple ownership check)
-- Note: Using ENABLE (not FORCE) to allow SECURITY DEFINER functions owned by backend-app
-- to bypass RLS for administrative operations like user creation
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE ai_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage FORCE ROW LEVEL SECURITY;

-- ============================================================================
-- STEP 3: User-Scoped RLS Policies (Simple Ownership)
-- ============================================================================

-- Users can only access their own user record
CREATE POLICY "Users view own record" ON users
  FOR SELECT
  USING (id = current_user_id());

CREATE POLICY "Users update own record" ON users
  FOR UPDATE
  USING (id = current_user_id())
  WITH CHECK (id = current_user_id());

-- Allow system functions (SECURITY DEFINER) to insert users
-- This policy allows INSERT operations, which is needed for fn_create_user
-- The function itself handles validation and security
CREATE POLICY "System functions can insert users" ON users
  FOR INSERT
  WITH CHECK (true);

-- User settings
CREATE POLICY "Users view own settings" ON user_settings
  FOR SELECT
  USING (user_id = current_user_id());

-- Allow system functions to insert user settings (needed for fn_create_user)
CREATE POLICY "System functions can insert settings" ON user_settings
  FOR INSERT
  WITH CHECK (true);

CREATE POLICY "Users update own settings" ON user_settings
  FOR UPDATE
  USING (user_id = current_user_id())
  WITH CHECK (user_id = current_user_id());

-- Email preferences
CREATE POLICY "Users view own email prefs" ON email_preferences
  FOR SELECT
  USING (user_id = current_user_id());

-- Allow system functions to insert email preferences (needed for fn_create_user)
CREATE POLICY "System functions can insert email prefs" ON email_preferences
  FOR INSERT
  WITH CHECK (true);

CREATE POLICY "Users update own email prefs" ON email_preferences
  FOR UPDATE
  USING (user_id = current_user_id())
  WITH CHECK (user_id = current_user_id());

-- Subscriptions
CREATE POLICY "Users view own subscription" ON subscriptions
  FOR SELECT
  USING (user_id = current_user_id());

CREATE POLICY "Users insert own subscription" ON subscriptions
  FOR INSERT
  WITH CHECK (user_id = current_user_id());

CREATE POLICY "Users update own subscription" ON subscriptions
  FOR UPDATE
  USING (user_id = current_user_id())
  WITH CHECK (user_id = current_user_id());

-- AI sessions
CREATE POLICY "Users view own AI sessions" ON ai_sessions
  FOR SELECT
  USING (user_id = current_user_id());

CREATE POLICY "Users insert own AI sessions" ON ai_sessions
  FOR INSERT
  WITH CHECK (user_id = current_user_id());

CREATE POLICY "Users update own AI sessions" ON ai_sessions
  FOR UPDATE
  USING (user_id = current_user_id())
  WITH CHECK (user_id = current_user_id());

-- AI messages
CREATE POLICY "Users view own AI messages" ON ai_messages
  FOR SELECT
  USING ((SELECT user_id FROM ai_sessions WHERE id = session_id) = current_user_id());

CREATE POLICY "Users insert own AI messages" ON ai_messages
  FOR INSERT
  WITH CHECK ((SELECT user_id FROM ai_sessions WHERE id = session_id) = current_user_id());

-- AI usage
CREATE POLICY "Users view own AI usage" ON ai_usage
  FOR SELECT
  USING (user_id = current_user_id());

CREATE POLICY "Users insert own AI usage" ON ai_usage
  FOR INSERT
  WITH CHECK (user_id = current_user_id());
