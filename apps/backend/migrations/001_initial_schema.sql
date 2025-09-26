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
  is_deleted BOOLEAN DEFAULT false,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_firebase_uid ON users(firebase_uid);
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_created_desc ON users(created_at DESC);
CREATE INDEX idx_users_deleted ON users(is_deleted) WHERE is_deleted = true;

-- Email preferences (normalized from User.emlPref)
CREATE TABLE email_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  opt_out_all BOOLEAN DEFAULT false,
  opt_out_service_updates BOOLEAN DEFAULT false,
  opt_out_features BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- AI preferences (normalized from User.aiPreferences)
CREATE TABLE ai_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ai_enabled BOOLEAN DEFAULT false,
  provider TEXT CHECK (provider IN ('openai', 'gemini')),
  reasoning_level TEXT CHECK (reasoning_level IN ('minimal', 'low', 'medium', 'high')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- User settings (normalized from Settings interface)
CREATE TABLE user_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_selected_budget_id UUID,
  planner_header_type INTEGER DEFAULT 0 CHECK (planner_header_type BETWEEN 0 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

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
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_deleted BOOLEAN DEFAULT false,
  deleted_at TIMESTAMPTZ,
  is_ai_generated BOOLEAN DEFAULT false,
  is_integrated_ai BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_budgets_user_sort ON budgets(user_id, sort_order);
CREATE INDEX idx_budgets_user_active ON budgets(user_id, is_deleted) WHERE is_deleted = false;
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
  sort_order INTEGER NOT NULL DEFAULT 0,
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
  sort_order INTEGER NOT NULL DEFAULT 0,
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
  sort_order INTEGER NOT NULL DEFAULT 0,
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
  sort_order INTEGER,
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
  permission TEXT NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'edit', 'admin')),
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

-- User token usage tracking (daily aggregates)
CREATE TABLE user_token_usage (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date DATE NOT NULL,
  tokens_used INTEGER NOT NULL DEFAULT 0,
  sessions_count INTEGER NOT NULL DEFAULT 0,
  last_updated TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_user_date UNIQUE (user_id, usage_date)
);

-- Indexes for token usage
CREATE INDEX idx_token_usage_user_id ON user_token_usage(user_id);
CREATE INDEX idx_token_usage_date ON user_token_usage(usage_date);
CREATE INDEX idx_token_usage_user_date ON user_token_usage(user_id, usage_date);

-- ============================================================================
-- HISTORY TABLE (For resolved/deleted budget items)
-- ============================================================================

CREATE TABLE history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, -- The event instance position
  status CHAR(1) NOT NULL CHECK (status IN ('R', 'D')), -- Resolved or Deleted
  date DATE NOT NULL, -- When this was resolved/deleted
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

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for history
CREATE INDEX idx_history_budget_date ON history(budget_id, date DESC);
CREATE INDEX idx_history_item_id ON history(item_id);
CREATE INDEX idx_history_status ON history(status);
CREATE INDEX idx_history_date_desc ON history(date DESC);
CREATE INDEX idx_history_due_date ON history(due_date);
CREATE INDEX idx_history_budget_status_date ON history(budget_id, status, date DESC);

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
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Apply update triggers
CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_email_preferences_updated_at BEFORE UPDATE ON email_preferences
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_ai_preferences_updated_at BEFORE UPDATE ON ai_preferences
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_user_settings_updated_at BEFORE UPDATE ON user_settings
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_subscriptions_updated_at BEFORE UPDATE ON subscriptions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_budgets_updated_at BEFORE UPDATE ON budgets
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_accounts_updated_at BEFORE UPDATE ON accounts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_categories_updated_at BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_items_updated_at BEFORE UPDATE ON items
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_schedules_updated_at BEFORE UPDATE ON schedules
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_item_event_changes_updated_at BEFORE UPDATE ON item_event_changes
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
CREATE TRIGGER update_ai_sessions_updated_at BEFORE UPDATE ON ai_sessions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- Function to generate search terms for history full text search
CREATE OR REPLACE FUNCTION generate_search_terms(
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
CREATE OR REPLACE FUNCTION populate_history_search_terms()
RETURNS TRIGGER AS $$
DECLARE
  terms TEXT[];
  term TEXT;
BEGIN
  -- Generate search terms
  terms := generate_search_terms(
    NEW.name,
    NEW.description,
    NEW.category_name,
    NEW.account_name
  );

  -- Insert search terms
  FOREACH term IN ARRAY terms
  LOOP
    INSERT INTO history_search_terms (history_id, search_term)
    VALUES (NEW.id, term)
    ON CONFLICT DO NOTHING;
  END LOOP;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER populate_history_search_terms_trigger
AFTER INSERT ON history
FOR EACH ROW EXECUTE FUNCTION populate_history_search_terms();

-- Function to expire old AI sessions (can be called periodically)
CREATE OR REPLACE FUNCTION expire_old_ai_sessions(cutoff_timestamp TIMESTAMPTZ)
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
-- VIEWS FOR EFFICIENT DATA RETRIEVAL
-- ============================================================================

-- View to get complete user data with all preferences
CREATE OR REPLACE VIEW users_complete AS
SELECT
  u.*,
  ep.opt_out_all as email_opt_out_all,
  ep.opt_out_service_updates as email_opt_out_service,
  ep.opt_out_features as email_opt_out_features,
  ap.ai_enabled,
  ap.provider as ai_provider,
  ap.reasoning_level as ai_reasoning_level,
  s.status as subscription_status,
  s.tier as subscription_tier,
  s.source as subscription_source,
  s.expires_at as subscription_expires_at,
  s.stripe_customer_id,
  s.stripe_subscription_id,
  us.last_selected_budget_id,
  us.planner_header_type
FROM users u
LEFT JOIN email_preferences ep ON u.id = ep.user_id
LEFT JOIN ai_preferences ap ON u.id = ap.user_id
LEFT JOIN subscriptions s ON u.id = s.user_id
LEFT JOIN user_settings us ON u.id = us.user_id;

-- View to get items with all schedules
CREATE OR REPLACE VIEW items_with_schedules AS
SELECT
  i.*,
  json_agg(
    json_build_object(
      'id', s.id,
      'amount', s.amount,
      'is_repeating', s.is_repeating,
      'is_weekly', s.is_weekly,
      'interval_every', s.interval_every,
      'one_time_date', s.one_time_date,
      'start_date', s.start_date,
      'has_end', s.has_end,
      'end_date', s.end_date,
      'monthly_dates', (
        SELECT array_agg(day_of_month ORDER BY day_of_month)
        FROM schedule_monthly_dates
        WHERE schedule_id = s.id
      ),
      'weekdays', (
        SELECT array_agg(day_of_week ORDER BY day_of_week)
        FROM schedule_weekdays
        WHERE schedule_id = s.id
      )
    )
  ) as schedules
FROM items i
LEFT JOIN schedules s ON i.id = s.item_id
GROUP BY i.id;