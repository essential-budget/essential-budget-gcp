-- Enable required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Extensions for receipt tracking and grocery optimization
CREATE EXTENSION IF NOT EXISTS "pg_trgm";  -- For fuzzy text search
CREATE EXTENSION IF NOT EXISTS "unaccent"; -- For accent-insensitive search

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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_firebase_uid ON users(firebase_uid);
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_created_desc ON users(created_at DESC);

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
  ai_enabled BOOLEAN DEFAULT true,
  ai_reasoning_level TEXT DEFAULT 'low' CHECK (ai_reasoning_level IN ('minimal', 'low', 'medium', 'high')),
  use_integrated_ai BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON COLUMN user_settings.max_events_per_day IS 'Maximum number of events to display per day in calendar month view (NULL = show all)';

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

-- Budgets table
CREATE TABLE budgets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  sort_order NUMERIC(15, 8) NOT NULL DEFAULT 100,
  is_ai_generated BOOLEAN DEFAULT false,
  is_integrated_ai BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_budgets_user_sort ON budgets(user_id, sort_order);
CREATE INDEX idx_budgets_created_desc ON budgets(created_at DESC);

-- Accounts table
CREATE TABLE accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  balance INTEGER NOT NULL DEFAULT 0, -- Amount in minor units (cents)
  foreground_color TEXT,
  background_color TEXT,
  icon_name TEXT,
  sort_order NUMERIC(15, 8) NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_accounts_budget_sort ON accounts(budget_id, sort_order);
CREATE INDEX idx_accounts_budget_id ON accounts(budget_id);

-- Categories table
CREATE TABLE categories (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES categories(id) ON DELETE CASCADE,
  type CHAR(1) NOT NULL CHECK (type IN ('I', 'E')),
  name TEXT NOT NULL,
  description TEXT,
  icon_name TEXT,
  foreground_color TEXT,
  background_color TEXT,
  sort_order NUMERIC(15, 8) NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_categories_budget_sort ON categories(budget_id, sort_order);
CREATE INDEX idx_categories_budget_type ON categories(budget_id, type);
CREATE INDEX idx_categories_parent_id ON categories(parent_id) WHERE parent_id IS NOT NULL;

-- Items table (budget line items)
CREATE TABLE items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  bank_description TEXT, -- How it appears on bank statements (premium)
  track_actuals BOOLEAN DEFAULT false, -- Track actual spending vs budget
  auto_pay BOOLEAN DEFAULT false,
  sort_order NUMERIC(15, 8) NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_items_budget_sort ON items(budget_id, sort_order);
CREATE INDEX idx_items_account_id ON items(account_id);
CREATE INDEX idx_items_category_id ON items(category_id);
CREATE INDEX idx_items_track ON items(budget_id, track_actuals) WHERE track_actuals = true;

-- Item deleted positions (normalized from Item.del[])
CREATE TABLE item_deleted_positions (
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (item_id, position)
);

-- Item resolved positions (normalized from Item.res[])
CREATE TABLE item_resolved_positions (
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  resolved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (item_id, position)
);

-- Schedules table (normalized from Schedule interface)
CREATE TABLE schedules (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL, -- Amount in minor units (cents)
  is_repeating BOOLEAN DEFAULT false,
  is_weekly BOOLEAN DEFAULT false, -- false means monthly
  interval_every INTEGER, -- Every N weeks/months
  one_time_date DATE, -- For one-time occurrences
  start_date DATE,
  has_end BOOLEAN DEFAULT false,
  end_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_schedules_item_id ON schedules(item_id);
CREATE INDEX idx_schedules_start_date ON schedules(start_date) WHERE start_date IS NOT NULL;
CREATE INDEX idx_schedules_one_time ON schedules(one_time_date) WHERE one_time_date IS NOT NULL;

-- Schedule monthly dates (normalized from Schedule.dts[])
-- For "monthly on the 1st and 15th" type schedules
CREATE TABLE schedule_monthly_dates (
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  day_of_month INTEGER NOT NULL CHECK (day_of_month BETWEEN 1 AND 32), -- 32 = last day
  PRIMARY KEY (schedule_id, day_of_month)
);

-- Schedule weekdays (normalized from Schedule.dys[])
-- 1=Sunday, 2=Monday, etc.
CREATE TABLE schedule_weekdays (
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 1 AND 7),
  PRIMARY KEY (schedule_id, day_of_week)
);

-- Item event changes (persisted changes to calculated events)
-- Changes remain in this table even when resolved/deleted (marked with is_in_history flag)
-- On undo, the is_in_history flag is set back to false and history record is deleted
CREATE TABLE item_event_changes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, -- The event instance position
  name TEXT,
  description TEXT,
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  sort_order NUMERIC(15, 8), -- Only set when user explicitly reorders items
  amount INTEGER, -- Amount in minor units (cents)
  status CHAR(1) CHECK (status IN ('S', 'P', 'R', 'D')), -- Scheduled/Paid/Resolved/Deleted
  pay_on_date DATE,
  paid_date DATE,
  is_in_history BOOLEAN DEFAULT false,  -- True when associated with a history record (resolved or deleted)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_item_position UNIQUE (item_id, position)
);

CREATE INDEX idx_event_changes_item_pos ON item_event_changes(item_id, position);
CREATE INDEX idx_event_changes_budget_id ON item_event_changes(budget_id);
CREATE INDEX idx_event_changes_pay_date ON item_event_changes(pay_on_date) WHERE pay_on_date IS NOT NULL;
CREATE INDEX idx_event_changes_active ON item_event_changes(item_id, is_in_history) WHERE is_in_history = false;

-- Transactions for tracking actual spending (normalized from ItemEventChange.txs[])
CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  item_event_change_id UUID NOT NULL REFERENCES item_event_changes(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL, -- Amount in minor units (cents)
  date DATE NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_transactions_event_id ON transactions(item_event_change_id);
CREATE INDEX idx_transactions_date ON transactions(date);

-- Transaction hashes for deduplication (normalized from Item.txHsh[])
CREATE TABLE transaction_hashes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  hash VARCHAR(64) NOT NULL, -- SHA256 hash
  processed_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_item_hash UNIQUE (item_id, hash)
);

CREATE INDEX idx_tx_hashes_item_id ON transaction_hashes(item_id);
CREATE INDEX idx_tx_hashes_hash ON transaction_hashes(hash);
CREATE INDEX idx_tx_hashes_processed ON transaction_hashes(processed_date);

-- Budget shares table (for sharing feature)
CREATE TABLE budget_shares (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  shared_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shared_with_email TEXT NOT NULL,
  shared_with_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'edit', 'owner')),
  accepted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_shares_budget_id ON budget_shares(budget_id);
CREATE INDEX idx_shares_shared_with ON budget_shares(shared_with_user_id) WHERE shared_with_user_id IS NOT NULL;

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
-- HISTORY TABLE (For resolved/deleted budget items)
-- ============================================================================

CREATE TABLE history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, -- The event instance position
  status CHAR(1) NOT NULL CHECK (status IN ('R', 'D')), -- Resolved or Deleted
  date TIMESTAMPTZ NOT NULL, -- When this item was resolved/deleted (with timestamp)
  due_date DATE NOT NULL, -- Original scheduled due date

  -- Item/change data at time of resolution/deletion
  name TEXT NOT NULL,
  description TEXT,
  amount INTEGER NOT NULL, -- Actual amount in minor units (cents)
  budgeted_amount INTEGER, -- Original budgeted amount in minor units (cents)
  paid_date DATE,

  -- Account info at time of resolution
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  account_name TEXT,

  -- Category info at time of resolution
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  category_type CHAR(1) CHECK (category_type IN ('I', 'E')),
  category_name TEXT,

  -- Category styling (copied from category at resolution time)
  foreground_color TEXT,  -- clr field from frontend
  background_color TEXT,  -- bg field from frontend
  icon_name TEXT,  -- icn field from frontend

  -- Entity hashes for undo validation (optional for backward compatibility)
  item_hash TEXT,  -- Hash of item at resolution time
  account_hash TEXT,  -- Hash of account at resolution time
  category_hash TEXT,  -- Hash of category at resolution time

  -- Transaction hash if this resolution was from transaction matching
  transaction_hash TEXT,  -- Used for audit trail and undo operations

  -- Reference to the item_event_change that was resolved/deleted, if any
  change_id UUID REFERENCES item_event_changes(id) ON DELETE SET NULL,

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for history
CREATE INDEX idx_history_budget_date ON history(budget_id, date DESC);
CREATE INDEX idx_history_item_id ON history(item_id);
CREATE INDEX idx_history_status ON history(status);
CREATE INDEX idx_history_date_desc ON history(date DESC);
CREATE INDEX idx_history_due_date ON history(due_date);
CREATE INDEX idx_history_budget_status_date ON history(budget_id, status, date DESC);
CREATE INDEX idx_history_change_id ON history(change_id);

-- Full text search table for history
CREATE TABLE history_search_terms (
  history_id UUID NOT NULL REFERENCES history(id) ON DELETE CASCADE,
  search_term TEXT NOT NULL,
  PRIMARY KEY (history_id, search_term)
);

CREATE INDEX idx_history_search_term ON history_search_terms(search_term);
CREATE INDEX idx_history_search_history_id ON history_search_terms(history_id);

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
CREATE TRIGGER update_budgets_updated_at BEFORE UPDATE ON budgets
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_accounts_updated_at BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_categories_updated_at BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_items_updated_at BEFORE UPDATE ON items
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_schedules_updated_at BEFORE UPDATE ON schedules
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_item_event_changes_updated_at BEFORE UPDATE ON item_event_changes
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_ai_sessions_updated_at BEFORE UPDATE ON ai_sessions
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Function to generate search terms for history full text search
CREATE OR REPLACE FUNCTION fn_generate_search_terms(
  p_name TEXT,
  p_description TEXT,
  p_category_name TEXT,
  p_account_name TEXT
) RETURNS TEXT[] AS $$
DECLARE
  terms TEXT[];
BEGIN
  terms := ARRAY[]::TEXT[];

  -- Add name words
  IF p_name IS NOT NULL THEN
    terms := terms || string_to_array(lower(p_name), ' ');
  END IF;

  -- Add description words
  IF p_description IS NOT NULL THEN
    terms := terms || string_to_array(lower(p_description), ' ');
  END IF;

  -- Add category name
  IF p_category_name IS NOT NULL THEN
    terms := terms || string_to_array(lower(p_category_name), ' ');
  END IF;

  -- Add account name
  IF p_account_name IS NOT NULL THEN
    terms := terms || string_to_array(lower(p_account_name), ' ');
  END IF;

  -- Remove duplicates and empty strings
  terms := ARRAY(SELECT DISTINCT u FROM unnest(terms) u WHERE u != '');

  RETURN terms;
END;
$$ LANGUAGE plpgsql;

-- Trigger to populate history search terms
CREATE OR REPLACE FUNCTION fn_populate_history_search_terms()
RETURNS TRIGGER AS $$
DECLARE
  terms TEXT[];
  term TEXT;
BEGIN
  -- Generate search terms using the correct function name with fn_ prefix
  terms := fn_generate_search_terms(
    NEW.name,
    NEW.description,
    NEW.category_name,
    NEW.account_name
  );

  -- Delete existing terms for this history item
  DELETE FROM history_search_terms WHERE history_id = NEW.id;

  -- Insert new terms
  FOREACH term IN ARRAY terms
  LOOP
    INSERT INTO history_search_terms (history_id, search_term)
    VALUES (NEW.id, term);
  END LOOP;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER populate_history_search_terms_trigger
AFTER INSERT ON history
FOR EACH ROW EXECUTE FUNCTION fn_populate_history_search_terms();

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
-- RECEIPT TRACKING TABLES
-- ============================================================================

-- Main receipts table
CREATE TABLE IF NOT EXISTS receipts (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Merchant data
  merchant VARCHAR(255) NOT NULL,
  merchant_normalized VARCHAR(255) GENERATED ALWAYS AS (lower(trim(merchant))) STORED,
  merchant_category VARCHAR(50),
  store_location_id UUID,

  -- Geographic data for price analysis
  latitude DECIMAL(10,8),
  longitude DECIMAL(11,8),
  city VARCHAR(100),
  state VARCHAR(50),
  zip VARCHAR(10),
  country VARCHAR(2) DEFAULT 'US',

  -- Transaction data
  transaction_date DATE NOT NULL,
  transaction_time TIME,
  total INTEGER NOT NULL CHECK (total >= 0), -- Amount in minor units (cents)
  subtotal INTEGER, -- Amount in minor units (cents)
  tax INTEGER, -- Amount in minor units (cents)
  tip INTEGER, -- Amount in minor units (cents)
  payment_method VARCHAR(50),

  -- Full content preservation for indefinite storage
  image_url TEXT NOT NULL,              -- High-res image in Firebase Storage
  image_path TEXT NOT NULL,             -- Storage path for deletion
  ocr_text TEXT,                        -- Complete OCR text preserved
  ai_parsed_json JSONB,                 -- Full AI parsing result

  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  ocr_confidence DECIMAL(3,2),
  ai_confidence DECIMAL(3,2),
  processing_version VARCHAR(20),

  -- Search optimization
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(merchant, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(ocr_text, '')), 'B')
  ) STORED
);

-- Receipt items table
CREATE TABLE IF NOT EXISTS receipt_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  receipt_id UUID NOT NULL,

  -- Product identification
  product_name TEXT NOT NULL,
  product_normalized VARCHAR(255) GENERATED ALWAYS AS
    (lower(regexp_replace(product_name, '[^a-zA-Z0-9 ]', '', 'g'))) STORED,
  brand VARCHAR(100),
  category VARCHAR(50),
  barcode VARCHAR(50),

  -- Pricing for trend analysis
  quantity DECIMAL(10,3) DEFAULT 1,
  unit_type VARCHAR(20),  -- 'each', 'lb', 'oz', 'gallon', etc.
  price INTEGER, -- Amount in minor units (cents)
  unit_price INTEGER GENERATED ALWAYS AS (CASE WHEN quantity = 0 OR quantity IS NULL THEN NULL ELSE (price::DECIMAL / quantity)::INTEGER END) STORED, -- Price per unit in minor units
  total_price INTEGER, -- Amount in minor units (cents)
  discount INTEGER, -- Amount in minor units (cents)

  -- Metadata
  confidence_score DECIMAL(3,2),
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT fk_receipt_items_receipt
    FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
);

-- Store locations table
CREATE TABLE IF NOT EXISTS store_locations (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  merchant_normalized VARCHAR(255) NOT NULL,

  -- Location details
  street_address TEXT,
  city VARCHAR(100),
  state VARCHAR(50),
  zip VARCHAR(10),
  country VARCHAR(2) DEFAULT 'US',
  latitude DECIMAL(10,8),
  longitude DECIMAL(11,8),

  -- Store metadata
  phone VARCHAR(20),
  store_number VARCHAR(50),
  is_verified BOOLEAN DEFAULT false,

  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT unique_store_location
    UNIQUE(merchant_normalized, street_address, city, state)
);

-- Triggers for receipt tables
CREATE TRIGGER update_receipts_updated_at BEFORE UPDATE ON receipts
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

CREATE TRIGGER update_store_locations_updated_at BEFORE UPDATE ON store_locations
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- ============================================================================
-- GROCERY LIST TABLES
-- ============================================================================

-- Main grocery lists table
CREATE TABLE IF NOT EXISTS grocery_lists (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- List metadata
  name VARCHAR(255) NOT NULL,
  description TEXT,
  list_type VARCHAR(50) DEFAULT 'manual', -- 'manual', 'auto', 'smart', 'recurring'

  -- Optimization settings
  optimize_for VARCHAR(50) DEFAULT 'balanced', -- 'price', 'time', 'balanced'
  max_stores INTEGER DEFAULT 2,
  max_distance DECIMAL(5,2) DEFAULT 5.0, -- miles
  include_alternatives BOOLEAN DEFAULT true,
  use_community_data BOOLEAN DEFAULT true,

  -- Status and timing
  status VARCHAR(50) DEFAULT 'active', -- 'active', 'shopping', 'completed', 'archived'
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ,

  -- Generation metadata
  generation_method VARCHAR(50), -- 'manual', 'auto', 'ai_assisted'
  generation_time_ms INTEGER, -- Time taken to generate in milliseconds
  time_saved_minutes INTEGER, -- Estimated time saved vs manual creation

  -- Optimization results
  total_items INTEGER DEFAULT 0,
  estimated_cost INTEGER, -- Amount in minor units (cents)
  estimated_savings INTEGER, -- Amount in minor units (cents)

  CONSTRAINT check_positive_values CHECK (
    max_stores > 0 AND
    max_distance > 0
  )
);

-- Grocery list items
CREATE TABLE IF NOT EXISTS grocery_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  list_id UUID NOT NULL,

  -- Product identification
  product_name VARCHAR(255) NOT NULL,
  product_normalized VARCHAR(255) GENERATED ALWAYS AS
    (lower(regexp_replace(product_name, '[^a-zA-Z0-9 ]', '', 'g'))) STORED,
  brand VARCHAR(100),
  category VARCHAR(50),

  -- Quantity and units
  quantity DECIMAL(10,3) DEFAULT 1,
  unit_type VARCHAR(20), -- 'each', 'lb', 'oz', etc.

  -- Status
  checked BOOLEAN DEFAULT false,
  checked_at TIMESTAMPTZ,

  -- How it was added
  added_by VARCHAR(50) DEFAULT 'manual', -- 'manual', 'auto', 'suggested', 'recurring'
  suggestion_reason TEXT, -- Why it was suggested
  confidence_score DECIMAL(3,2), -- Confidence in the suggestion (0-1)

  -- Price intelligence
  user_historical_price INTEGER, -- User's average price for this item in minor units (cents)
  community_avg_price INTEGER, -- Community average price in minor units (cents)
  current_best_price INTEGER, -- Best current price found in minor units (cents)
  recommended_store VARCHAR(255), -- Where to buy for best price

  -- Alternative products
  alternatives JSONB, -- Array of alternative products with prices

  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  notes TEXT,

  CONSTRAINT fk_grocery_items_list
    FOREIGN KEY (list_id) REFERENCES grocery_lists(id) ON DELETE CASCADE
);

-- Purchase patterns for predictive suggestions
CREATE TABLE IF NOT EXISTS purchase_patterns (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  product_normalized VARCHAR(255) NOT NULL,

  -- Purchase frequency analysis
  purchase_count INTEGER DEFAULT 0,
  first_purchased DATE,
  last_purchased DATE,
  avg_frequency_days DECIMAL(10,2), -- Average days between purchases
  frequency_stddev DECIMAL(10,2), -- Standard deviation for consistency

  -- Quantity patterns
  typical_quantity DECIMAL(10,3),
  quantity_stddev DECIMAL(10,3),
  preferred_brand VARCHAR(100),
  preferred_store VARCHAR(255),

  -- Price patterns
  avg_price INTEGER, -- Average price in minor units (cents)
  min_price INTEGER, -- Minimum price in minor units (cents)
  max_price INTEGER, -- Maximum price in minor units (cents)
  last_price INTEGER, -- Last price in minor units (cents)

  -- Seasonal patterns
  seasonal_pattern JSONB, -- Monthly purchase frequency
  peak_months INTEGER[], -- Months with highest purchase frequency
  holiday_correlation VARCHAR(50)[], -- Holidays when frequently purchased

  -- Prediction scores
  days_since_last_purchase INTEGER, -- Will be calculated by application
  purchase_probability DECIMAL(3,2), -- Current probability of needing item

  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT unique_user_product_pattern
    UNIQUE(user_id, product_normalized)
);

-- Suggested items (items system thinks user might need)
CREATE TABLE IF NOT EXISTS suggested_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Product info
  product_normalized VARCHAR(255) NOT NULL,
  brand VARCHAR(100),
  typical_quantity DECIMAL(10,3),
  unit_type VARCHAR(20),

  -- Suggestion reasoning
  suggestion_type VARCHAR(50), -- 'pattern', 'seasonal', 'trending', 'complementary'
  suggestion_reason TEXT,
  confidence_score DECIMAL(3,2),
  urgency_score DECIMAL(3,2), -- How urgent/overdue the item is

  -- Price info
  last_price INTEGER, -- Last price in minor units (cents)
  current_best_price INTEGER, -- Current best price in minor units (cents)

  -- User interaction
  status VARCHAR(50) DEFAULT 'pending', -- 'pending', 'accepted', 'dismissed', 'snoozed'
  responded_at TIMESTAMPTZ,
  snooze_until DATE,

  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP + INTERVAL '7 days',

  CONSTRAINT unique_active_suggestion
    UNIQUE(user_id, product_normalized, status)
);

-- Create partial unique index for pending suggestions
CREATE UNIQUE INDEX idx_unique_pending_suggestions
  ON suggested_items(user_id, product_normalized)
  WHERE status = 'pending';

-- Update triggers for grocery tables
CREATE TRIGGER update_grocery_lists_updated_at BEFORE UPDATE ON grocery_lists
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

CREATE TRIGGER update_grocery_items_updated_at BEFORE UPDATE ON grocery_items
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

CREATE TRIGGER update_purchase_patterns_updated_at BEFORE UPDATE ON purchase_patterns
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- ============================================================================
-- COMMUNITY DATA TABLES
-- ============================================================================

-- Anonymous price data
CREATE TABLE IF NOT EXISTS community_prices (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,

  -- Product data (normalized and anonymized)
  product_normalized VARCHAR(255) NOT NULL,
  brand VARCHAR(100),
  category VARCHAR(50),

  -- Price data
  price INTEGER NOT NULL, -- Price in minor units (cents)
  unit_price INTEGER, -- Unit price in minor units (cents)
  quantity DECIMAL(10,3),
  unit_type VARCHAR(20),

  -- Location (generalized based on privacy settings)
  state VARCHAR(2),
  city VARCHAR(100),           -- Only if user allows
  zip_prefix VARCHAR(3),        -- First 3 digits only

  -- Store (normalized)
  merchant_normalized VARCHAR(255),
  merchant_category VARCHAR(50),

  -- Temporal (rounded for privacy)
  scanned_date DATE NOT NULL,  -- Rounded to week for privacy
  scanned_week DATE, -- Will be calculated in application for privacy

  -- Metadata
  confidence_score DECIMAL(3,2),
  data_quality_score DECIMAL(3,2),
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT unique_price_point UNIQUE (
    product_normalized, merchant_normalized,
    state, city, scanned_week
  ),
  CONSTRAINT check_price_positive CHECK (price > 0),
  CONSTRAINT check_scores CHECK (
    confidence_score >= 0 AND confidence_score <= 1 AND
    data_quality_score >= 0 AND data_quality_score <= 1
  )
);

-- Trending products (what's popular in the community)
CREATE TABLE IF NOT EXISTS trending_products (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,

  product_normalized VARCHAR(255) NOT NULL,
  category VARCHAR(50),

  -- Trend metrics
  purchase_count INTEGER DEFAULT 0,
  unique_users INTEGER DEFAULT 0, -- Approximate count for privacy
  growth_rate DECIMAL(5,2), -- Week-over-week growth percentage

  -- Location
  state VARCHAR(2),
  city VARCHAR(100),

  -- Time period
  trend_week DATE NOT NULL,

  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT unique_trending_product
    UNIQUE(product_normalized, state, city, trend_week)
);

-- ============================================================================
-- INDEXES FOR RECEIPT TRACKING AND GROCERY LISTS
-- ============================================================================

-- Receipt indexes
CREATE INDEX IF NOT EXISTS idx_receipts_user_date
  ON receipts(user_id, transaction_date DESC);

CREATE INDEX IF NOT EXISTS idx_receipts_merchant
  ON receipts(merchant_normalized, transaction_date DESC);

CREATE INDEX IF NOT EXISTS idx_receipts_search
  ON receipts USING GIN(search_vector);

CREATE INDEX IF NOT EXISTS idx_receipts_location
  ON receipts(state, city, transaction_date DESC);

CREATE INDEX IF NOT EXISTS idx_receipts_recent
  ON receipts(user_id, transaction_date DESC)
  WHERE transaction_date > '2024-01-01';

-- Receipt items indexes
CREATE INDEX IF NOT EXISTS idx_items_receipt
  ON receipt_items(receipt_id);

CREATE INDEX IF NOT EXISTS idx_items_price_analysis
  ON receipt_items(product_normalized, unit_price, quantity);

CREATE INDEX IF NOT EXISTS idx_items_brand_price
  ON receipt_items(brand, product_normalized, unit_price)
  WHERE brand IS NOT NULL;

-- Store locations indexes
CREATE INDEX IF NOT EXISTS idx_store_locations_merchant
  ON store_locations(merchant_normalized);

-- High value receipts index
CREATE INDEX IF NOT EXISTS idx_receipts_high_value
  ON receipts(user_id, transaction_date DESC)
  WHERE total > 100;

CREATE INDEX IF NOT EXISTS idx_items_discounted
  ON receipt_items(product_normalized, discount)
  WHERE discount > 0;

-- Grocery list indexes
CREATE INDEX IF NOT EXISTS idx_grocery_lists_user
  ON grocery_lists(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_grocery_lists_active
  ON grocery_lists(user_id, status)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_grocery_items_list
  ON grocery_items(list_id);

CREATE INDEX IF NOT EXISTS idx_grocery_items_unchecked
  ON grocery_items(list_id)
  WHERE checked = false;

-- Purchase patterns indexes
CREATE INDEX IF NOT EXISTS idx_purchase_patterns_user_product
  ON purchase_patterns(user_id, product_normalized);

CREATE INDEX IF NOT EXISTS idx_purchase_patterns_probability
  ON purchase_patterns(user_id, purchase_probability DESC)
  WHERE purchase_probability > 0.5;

-- Suggested items indexes
CREATE INDEX IF NOT EXISTS idx_suggested_items_user_pending
  ON suggested_items(user_id, urgency_score DESC)
  WHERE status = 'pending';

-- Community data indexes
CREATE INDEX IF NOT EXISTS idx_community_prices_product
  ON community_prices(product_normalized, scanned_week DESC);

CREATE INDEX IF NOT EXISTS idx_community_prices_location
  ON community_prices(state, city, product_normalized)
  WHERE city IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_community_prices_merchant
  ON community_prices(merchant_normalized, product_normalized);

CREATE INDEX IF NOT EXISTS idx_community_prices_quality
  ON community_prices(product_normalized, data_quality_score DESC)
  WHERE data_quality_score > 0.7;

-- Trending products indexes
CREATE INDEX IF NOT EXISTS idx_trending_products_week
  ON trending_products(trend_week DESC, growth_rate DESC);

CREATE INDEX IF NOT EXISTS idx_trending_products_location
  ON trending_products(state, city, trend_week DESC);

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
-- CONSTRAINTS
-- ============================================================================

-- Budget sharing constraint (prevent duplicate shares)
ALTER TABLE budget_shares
ADD CONSTRAINT unique_budget_share
UNIQUE (budget_id, shared_with_email);

-- ============================================================================
-- PERFORMANCE INDEXES
-- ============================================================================

-- Enable pg_stat_statements for query analysis (if not already enabled)
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;

-- User Email Lookup (Case-Insensitive)
-- Critical path: User authentication happens on every request
CREATE INDEX IF NOT EXISTS idx_users_email_lower
ON users(LOWER(email));

-- Budget Sharing Composite Index
-- Complex queries need both user and budget filtering
CREATE INDEX IF NOT EXISTS idx_shares_user_budget
ON budget_shares(shared_with_user_id, budget_id)
WHERE shared_with_user_id IS NOT NULL;

-- Performance baseline table for monitoring
CREATE TABLE IF NOT EXISTS index_performance_baseline (
  measured_at TIMESTAMP DEFAULT NOW(),
  query_fingerprint TEXT,
  calls BIGINT,
  mean_exec_time FLOAT,
  total_exec_time FLOAT,
  PRIMARY KEY (measured_at, query_fingerprint)
);
