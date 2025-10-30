-- ============================================================================
-- BUDGET MANAGEMENT FEATURE
-- ============================================================================
-- This migration contains all database objects for the budget management feature:
-- - Budget creation and sharing
-- - User-specific budget sort order (migration 010)
-- - Accounts and categories
-- - Budget items with schedules
-- - Item event changes and transactions (updated schema from migration 004)
-- - Transaction source tracking (migrations 013-014)
-- - History tracking for resolved/deleted items (migration 012)
-- - Full-text search for history
-- - Row-level security policies

-- ============================================================================
-- ENUMS
-- ============================================================================

-- Create enum for transaction source (from migration 013)
CREATE TYPE transaction_source AS ENUM ('manual', 'bank-reconciled');

-- ============================================================================
-- TABLES
-- ============================================================================

-- Budgets table (sort_order removed per migration 011)
-- NOTE: user_id column removed - ownership is now determined solely by budget_access table
CREATE TABLE budgets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  is_ai_generated BOOLEAN DEFAULT false,
  is_integrated_ai BOOLEAN DEFAULT false,
  share_details_visible_to_all BOOLEAN NOT NULL DEFAULT FALSE,
  is_public BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON COLUMN budgets.share_details_visible_to_all IS
'Controls whether all shared users (editors/viewers) can see the full list of people the budget is shared with.
If FALSE (default), only owners see the full list. Editors/viewers only see who shared with them and when.
If TRUE, all shared users can see the complete sharing list.';

COMMENT ON COLUMN budgets.is_public IS
  'Whether this budget is publicly accessible via link. Public budgets have unlimited subscribers with view-only access. Only owners can set this flag.';

COMMENT ON TABLE budgets IS
  'Budget table. NOTE: Ownership is stored in budget_access table, not here. Multiple users can be owners of a single budget.';

CREATE INDEX idx_budgets_created_desc ON budgets(created_at DESC);
CREATE INDEX idx_budgets_public ON budgets(is_public) WHERE is_public = true;

-- User budget sort table (from migration 010)
-- Each user maintains their own sort order for budgets (owned, shared, public)
CREATE TABLE user_budget_sort (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  sort_order NUMERIC(15, 8) NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Each user can have each budget in their list only once
  CONSTRAINT user_budget_sort_unique UNIQUE (user_id, budget_id)
);

CREATE INDEX idx_user_budget_sort_user_id_sort ON user_budget_sort(user_id, sort_order);
CREATE INDEX idx_user_budget_sort_budget_id ON user_budget_sort(budget_id);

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
  type CHAR(1) NOT NULL CHECK (type IN ('I', 'E', 'T')),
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
  transfer_to_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  description TEXT,
  bank_description TEXT, -- How it appears on bank statements (premium)
  track_actuals BOOLEAN DEFAULT false, -- Track actual spending vs budget
  auto_pay BOOLEAN DEFAULT false,
  sort_order NUMERIC(15, 8) NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Transfer items cannot transfer from an account to itself
  CONSTRAINT items_transfer_different_accounts CHECK (transfer_to_account_id IS NULL OR transfer_to_account_id != account_id)
);

CREATE INDEX idx_items_budget_sort ON items(budget_id, sort_order);
CREATE INDEX idx_items_account_id ON items(account_id);
CREATE INDEX idx_items_category_id ON items(category_id);
CREATE INDEX idx_items_track ON items(budget_id, track_actuals) WHERE track_actuals = true;
CREATE INDEX idx_items_transfer_to_account ON items(transfer_to_account_id) WHERE transfer_to_account_id IS NOT NULL;
CREATE INDEX idx_items_budget_transfer ON items(budget_id, transfer_to_account_id) WHERE transfer_to_account_id IS NOT NULL;

COMMENT ON COLUMN items.transfer_to_account_id IS 'For Transfer-type items: destination account. Source is account_id. NULL for Income/Expense items. Must be different from account_id.';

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
-- Changes remain in this table even when resolved/deleted (marked with in_history flag)
-- On undo, the in_history flag is set back to false and history record is deleted
-- NOTE: Column renamed from is_in_history to in_history per migration 005
CREATE TABLE item_event_changes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, -- The event instance position
  name TEXT,
  description TEXT,
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  transfer_to_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  sort_order NUMERIC(15, 8), -- Only set when user explicitly reorders items
  amount INTEGER, -- Amount in minor units (cents)
  status CHAR(1) CHECK (status IN ('S', 'P', 'R', 'D')), -- Scheduled/Paid/Resolved/Deleted
  pay_on_date DATE,
  paid_date DATE,
  in_history BOOLEAN DEFAULT false,  -- True when associated with a history record (resolved or deleted)
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_item_position UNIQUE (item_id, position)
);

CREATE INDEX idx_event_changes_item_pos ON item_event_changes(item_id, position);
CREATE INDEX idx_event_changes_budget_id ON item_event_changes(budget_id);
CREATE INDEX idx_event_changes_pay_date ON item_event_changes(pay_on_date) WHERE pay_on_date IS NOT NULL;
CREATE INDEX idx_event_changes_active ON item_event_changes(item_id, in_history) WHERE in_history = false;

-- Transactions for tracking actual spending (updated schema from migration 004)
-- Links directly to items via item_id + position instead of item_event_change_id
CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, -- Event position within the item's schedule
  amount INTEGER NOT NULL, -- Amount in minor units (cents), negative for expenses
  date DATE NOT NULL,
  description TEXT,
  source transaction_source NOT NULL DEFAULT 'manual', -- Added in migration 013
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Prevent duplicate transactions for the same item event
  CONSTRAINT unique_transaction UNIQUE(item_id, position, date, amount, description)
);

CREATE INDEX idx_transactions_item_pos ON transactions(item_id, position);
CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_item_id ON transactions(item_id);
CREATE INDEX idx_transactions_source ON transactions(source); -- Added in migration 013

COMMENT ON TABLE transactions IS 'Stores actual transactions matched to budget item events for tracking spending';
COMMENT ON COLUMN transactions.position IS 'Position of the item event this transaction resolves (calculated from schedules)';
COMMENT ON COLUMN transactions.amount IS 'Transaction amount in minor units (cents), negative for expenses';
COMMENT ON COLUMN transactions.source IS 'Source of transaction: manual (user-entered) or bank-reconciled (matched from bank statement)';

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

-- Budget access table (access control list for budgets)
-- This is the single source of truth for budget ownership
CREATE TABLE budget_access (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  shared_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  shared_with_email TEXT NOT NULL,
  shared_with_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'view' CHECK (permission IN ('view', 'edit', 'owner')),
  accepted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE budget_access IS
  'Access control list for budgets. Defines who can access each budget and with what permission level (view/edit/owner). This is the single source of truth for budget ownership.';

COMMENT ON COLUMN budget_access.shared_by_user_id IS
  'User who granted this access (may be NULL if the granter deleted their account)';

CREATE INDEX idx_budget_access_budget_id ON budget_access(budget_id);
CREATE INDEX idx_budget_access_user_id ON budget_access(shared_with_user_id) WHERE shared_with_user_id IS NOT NULL;
-- Composite index for history retention trigger and access control queries
-- Used when finding budget owner (retention) or checking user permissions (API routes)
CREATE INDEX idx_budget_access_permission_lookup ON budget_access(budget_id, permission, accepted_at)
  WHERE accepted_at IS NOT NULL;

-- Budget access constraint (prevent duplicate access grants)
ALTER TABLE budget_access
ADD CONSTRAINT unique_budget_access
UNIQUE (budget_id, shared_with_email);

-- Public budget users table (for unlimited public budget subscriptions)
CREATE TABLE public_budget_users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_budget_user UNIQUE (budget_id, user_id)
);

CREATE INDEX idx_public_budget_users_budget ON public_budget_users(budget_id);
CREATE INDEX idx_public_budget_users_user ON public_budget_users(user_id);
CREATE INDEX idx_public_budget_users_subscribed ON public_budget_users(subscribed_at DESC);

COMMENT ON TABLE public_budget_users IS
  'Tracks users who have added public budgets to their list. Users opt-in to add (unlike direct shares which are owner-initiated). All access is view-only.';

-- ============================================================================
-- HISTORY TABLE (For resolved/deleted budget items)
-- ============================================================================

CREATE TABLE history (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, -- The event instance position
  status CHAR(1) NOT NULL CHECK (status IN ('R', 'D')), -- Resolved or Deleted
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
  transfer_to_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  transfer_to_account_name TEXT,

  -- Category info at time of resolution
  category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
  category_type CHAR(1) CHECK (category_type IN ('I', 'E', 'T')),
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

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Searchable text field (populated by backend with formatted values)
  -- Includes: name, description, category, account, formatted amount, formatted dates, status
  search_text TEXT,

  -- Full-text search vector (PostgreSQL FTS) - generated from search_text
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(search_text, ''))
  ) STORED
);

-- Indexes for history
CREATE INDEX idx_history_budget_created_at ON history(budget_id, created_at DESC);
CREATE INDEX idx_history_item_id ON history(item_id);
CREATE INDEX idx_history_status ON history(status);
CREATE INDEX idx_history_created_at_desc ON history(created_at DESC);
CREATE INDEX idx_history_due_date ON history(due_date);
CREATE INDEX idx_history_budget_status_created_at ON history(budget_id, status, created_at DESC);
CREATE INDEX idx_history_change_id ON history(change_id);
-- FIFO deletion index for non-premium users (retention trigger queries oldest records ASC)
CREATE INDEX idx_history_budget_created_at_asc ON history(budget_id, created_at ASC);

-- Full-text search index using GIN for efficient text search
CREATE INDEX idx_history_search ON history USING GIN(search_vector);

-- History transactions table (from migration 012)
-- Stores transaction data when events are resolved/deleted
-- Allows restoring transactions when history is undone
CREATE TABLE history_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  history_id UUID NOT NULL REFERENCES history(id) ON DELETE CASCADE,
  item_id UUID NOT NULL,  -- Denormalized for queries, no FK (item may be deleted)
  position INTEGER NOT NULL,
  amount INTEGER NOT NULL, -- Amount in minor units (cents), negative for expenses
  date DATE NOT NULL,
  description TEXT,
  source transaction_source NOT NULL DEFAULT 'manual', -- Added in migration 014
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_history_transactions_history_id ON history_transactions(history_id);
CREATE INDEX idx_history_transactions_item_pos ON history_transactions(item_id, position);
CREATE INDEX idx_history_transactions_date ON history_transactions(date);
CREATE INDEX idx_history_transactions_source ON history_transactions(source); -- Added in migration 014

COMMENT ON TABLE history_transactions IS 'Archives transaction data when events are resolved/deleted. Restored on undo, deleted with history record.';
COMMENT ON COLUMN history_transactions.history_id IS 'Links to history record, CASCADE deletes when history is deleted';
COMMENT ON COLUMN history_transactions.item_id IS 'Denormalized item_id (no FK) - item may be deleted but we keep transaction history';
COMMENT ON COLUMN history_transactions.position IS 'Position of the event this transaction belonged to';
COMMENT ON COLUMN history_transactions.source IS 'Source of archived transaction: manual (user-entered) or bank-reconciled (matched from bank statement)';

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- Apply update triggers (using fn_trigger_update_updated_at from 001_shared.sql)
CREATE TRIGGER update_budgets_updated_at BEFORE UPDATE ON budgets
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
CREATE TRIGGER update_user_budget_sort_updated_at BEFORE UPDATE ON user_budget_sort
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
CREATE TRIGGER trigger_update_public_budget_users_updated_at BEFORE UPDATE ON public_budget_users
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- ============================================================================
-- UTILITY FUNCTIONS
-- ============================================================================

-- Function to calculate MD5 hash of entity data for change detection
CREATE OR REPLACE FUNCTION fn_generate_entity_hash(data TEXT)
RETURNS TEXT AS $$
BEGIN
  RETURN MD5(data);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to check if a day number represents last day of month (32)
CREATE OR REPLACE FUNCTION fn_is_last_day_indicator(day_number INTEGER)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN day_number = 32;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to get the last day of month number for a given date
CREATE OR REPLACE FUNCTION fn_get_last_day_of_month(p_date DATE)
RETURNS INTEGER AS $$
BEGIN
  RETURN EXTRACT(DAY FROM (
    DATE_TRUNC('month', p_date) + INTERVAL '1 month' - INTERVAL '1 day'
  ))::INTEGER;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to normalize a date to noon UTC for timezone-safe operations
CREATE OR REPLACE FUNCTION fn_normalize_date_to_noon_utc(p_date DATE)
RETURNS TIMESTAMP WITH TIME ZONE AS $$
BEGIN
  RETURN p_date::TIMESTAMP AT TIME ZONE 'UTC' + INTERVAL '12 hours';
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to calculate next occurrence date for a schedule
CREATE OR REPLACE FUNCTION fn_calculate_next_occurrence(
  p_base_date DATE,
  p_is_weekly BOOLEAN,
  p_interval_every INTEGER
) RETURNS DATE AS $$
BEGIN
  IF p_is_weekly THEN
    RETURN p_base_date + (p_interval_every * INTERVAL '1 week')::INTERVAL;
  ELSE
    -- For monthly, handle edge cases like Jan 31 -> Feb 28/29
    RETURN (p_base_date + (p_interval_every * INTERVAL '1 month'))::DATE;
  END IF;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to check if user has access to budget (ownership, sharing, or public subscription)
-- STABLE: Result won't change within transaction (enables RLS query optimization)
-- This function is used by ALL RLS policies to check budget access
-- NOTE: budgets.user_id removed - budget_access is the ONLY source of truth
CREATE OR REPLACE FUNCTION fn_user_can_access_budget(
  p_user_id UUID,
  p_budget_id UUID,
  p_required_permission TEXT DEFAULT 'view'
) RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_has_access BOOLEAN;
  v_is_public BOOLEAN;
BEGIN
  -- Check if user is an owner via budget_access
  -- NOTE: Removed budgets.user_id check - budget_access is now the ONLY source of truth
  SELECT EXISTS(
    SELECT 1 FROM budget_access
    WHERE budget_id = p_budget_id
      AND shared_with_user_id = p_user_id
      AND permission = 'owner'
      AND accepted_at IS NOT NULL
      AND (expires_at IS NULL OR expires_at > NOW())
  ) INTO v_has_access;

  IF v_has_access THEN
    RETURN TRUE;
  END IF;

  -- Check if budget is public and user has added it
  -- Public budgets are always read-only (view permission only)
  IF p_required_permission = 'view' THEN
    -- Check if budget is public
    SELECT is_public INTO v_is_public
    FROM budgets
    WHERE id = p_budget_id;

    IF v_is_public THEN
      -- Check if user has added this public budget to their list
      SELECT EXISTS(
        SELECT 1 FROM public_budget_users
        WHERE budget_id = p_budget_id AND user_id = p_user_id
      ) INTO v_has_access;

      IF v_has_access THEN
        RETURN TRUE;
      END IF;
    END IF;
  END IF;

  -- Check if budget is shared with user via direct sharing
  IF p_required_permission = 'view' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  ELSIF p_required_permission = 'edit' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND permission IN ('edit', 'owner')
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  ELSIF p_required_permission = 'owner' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  END IF;

  RETURN v_has_access;
END;
$$;

COMMENT ON FUNCTION fn_user_can_access_budget IS
  'Checks if user has access to a budget via budget_access table (ownership or sharing) or public budget subscription. NOTE: budgets.user_id removed - budget_access is the single source of truth.';

-- Function to validate account belongs to budget
CREATE OR REPLACE FUNCTION fn_validate_account_budget(
  p_account_id UUID,
  p_budget_id UUID
) RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS(
    SELECT 1 FROM accounts
    WHERE id = p_account_id AND budget_id = p_budget_id
  );
END;
$$ LANGUAGE plpgsql;

-- Function to validate category belongs to budget
CREATE OR REPLACE FUNCTION fn_validate_category_budget(
  p_category_id UUID,
  p_budget_id UUID
) RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS(
    SELECT 1 FROM categories
    WHERE id = p_category_id AND budget_id = p_budget_id
  );
END;
$$ LANGUAGE plpgsql;

-- Function to check if a transaction hash already exists
CREATE OR REPLACE FUNCTION fn_transaction_hash_exists(
  p_item_id UUID,
  p_hash VARCHAR(64)
) RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS(
    SELECT 1 FROM transaction_hashes
    WHERE item_id = p_item_id AND hash = p_hash
  );
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- VIEWS FOR READ OPERATIONS WITH FIELD MAPPINGS
-- ============================================================================

-- View for budgets with field mappings (sort removed per migration 011)
-- NOTE: usr field removed - budget ownership is now in budget_access table
CREATE OR REPLACE VIEW v_budgets AS
SELECT
  b.id AS id,
  b.name AS nm,
  b.currency AS cur,
  b.is_ai_generated AS ai,
  b.is_integrated_ai AS "int",
  b.is_public AS "isPub"
FROM budgets b;

COMMENT ON VIEW v_budgets IS
  'Budget view with field mappings. NOTE: user_id removed - use budget_access to determine ownership.';

-- View for accounts with field mappings
CREATE OR REPLACE VIEW v_accounts AS
SELECT
  a.id AS id,
  a.budget_id AS bgt,
  a.name AS nm,
  a.description AS des,
  a.balance AS bal,
  a.foreground_color AS clr,
  a.background_color AS bg,
  a.icon_name AS icn,
  a.sort_order AS sort
FROM accounts a;

-- View for categories with field mappings
CREATE OR REPLACE VIEW v_categories AS
SELECT
  c.id AS id,
  c.budget_id AS bgt,
  c.type AS typ,
  c.name AS nm,
  c.description AS des,
  c.icon_name AS icn,
  c.foreground_color AS clr,
  c.background_color AS bg,
  c.sort_order AS sort,
  c.parent_id AS par
FROM categories c;

-- View for items with schedules and field mappings
CREATE OR REPLACE VIEW v_items AS
SELECT
  i.id AS id,
  i.budget_id AS bgt,
  i.name AS nm,
  i.description AS des,
  i.account_id AS act,
  i.category_id AS cat,
  i.auto_pay AS auto,
  i.sort_order AS sort,
  i.bank_description AS bnk,
  i.track_actuals AS trk,

  -- Deleted positions array
  (SELECT array_agg(position ORDER BY position)
   FROM item_deleted_positions
   WHERE item_id = i.id) AS del,

  -- Resolved positions array
  (SELECT array_agg(position ORDER BY position)
   FROM item_resolved_positions
   WHERE item_id = i.id) AS res,

  -- Transaction hashes array
  (SELECT json_agg(
    json_build_object(
      'h', th.hash,
      'd', th.processed_date
    ) ORDER BY th.processed_date DESC
  ) FROM transaction_hashes th
   WHERE th.item_id = i.id) AS "txHsh",

  -- Schedules array
  (SELECT json_agg(
    json_build_object(
      'amt', s.amount,
      'rep', s.is_repeating,
      'weekly', s.is_weekly,
      'evy', s.interval_every,
      'on', s.one_time_date,
      'dts', (SELECT array_agg(day_of_month ORDER BY day_of_month)
              FROM schedule_monthly_dates
              WHERE schedule_id = s.id),
      'beg', s.start_date,
      'hasEnd', s.has_end,
      'end', s.end_date,
      'dys', (SELECT array_agg(day_of_week ORDER BY day_of_week)
              FROM schedule_weekdays
              WHERE schedule_id = s.id)
    )
  ) FROM schedules s WHERE s.item_id = i.id) AS sch

FROM items i;

-- View for item event changes with field mappings
-- NOTE: Uses in_history column (renamed from is_in_history per migration 005)
CREATE OR REPLACE VIEW v_item_event_changes AS
SELECT
  iec.id AS id,
  iec.budget_id AS "budgetId",
  iec.item_id AS "itemId",
  iec.position AS pos,
  iec.name AS nm,
  iec.description AS des,
  iec.category_id AS cat,
  iec.account_id AS act,
  iec.sort_order AS sort,
  iec.amount AS amt,
  iec.status AS sts,
  iec.pay_on_date AS "payOn",
  iec.paid_date AS "pdOn",

  -- Transactions array (updated schema from migration 004)
  (SELECT json_agg(
    json_build_object(
      'id', t.id,
      'amount', t.amount,
      'date', t.date,
      'description', t.description,
      'source', t.source
    ) ORDER BY t.date
  ) FROM transactions t
   WHERE t.item_id = iec.item_id AND t.position = iec.position) AS txs

FROM item_event_changes iec
WHERE iec.in_history = false; -- Only show active changes

-- View for history items with field mappings
CREATE OR REPLACE VIEW v_history AS
SELECT
  h.id AS id,
  h.status AS sts,
  h.created_at AS dt,

  -- Item info
  h.budget_id AS "bgtId",
  h.item_id AS "itmId",
  h.position AS pos,
  h.due_date AS due,

  -- Item/change data
  h.name AS nm,
  h.description AS des,
  h.amount AS amt,
  h.paid_date AS pd,
  h.budgeted_amount AS "bgtAmt",

  -- Account info
  h.account_id AS "actId",
  h.account_name AS "actNm",

  -- Category info
  h.category_id AS "catId",
  h.category_type AS "catTyp",
  h.category_name AS "catNm",

  -- Category styling
  h.foreground_color AS clr,
  h.background_color AS bg,
  h.icon_name AS icn,

  -- Hashes for undo validation
  h.item_hash AS "itmHash",
  h.account_hash AS "actHash",
  h.category_hash AS "catHash",
  h.transaction_hash AS "txHsh"

FROM history h;

-- View for budget shares with field mappings
CREATE OR REPLACE VIEW v_budget_access AS
SELECT
  bs.id,
  bs.budget_id,
  bs.shared_by_user_id,
  bs.shared_with_email,
  bs.shared_with_user_id,
  bs.permission,
  bs.accepted_at,
  bs.expires_at,
  bs.created_at,

  -- Include budget name for display
  b.name AS budget_name,

  -- Include sharer's name
  u.display_name AS shared_by_name,
  u.email AS shared_by_email

FROM budget_access bs
JOIN budgets b ON bs.budget_id = b.id
JOIN users u ON bs.shared_by_user_id = u.id;

-- View for user's accessible budgets (owned or shared)
-- Updated to exclude sort from budgets per migration 011
-- NOTE: Ownership determined solely by budget_access table
CREATE OR REPLACE VIEW v_user_accessible_budgets AS
-- Owned budgets (via budget_access with permission='owner')
SELECT
  b.id,
  b.nm,
  b.cur,
  b.ai,
  b."int",
  ba.shared_with_user_id AS viewer_user_id,
  'owner' AS access_type,
  'owner' AS permission
FROM v_budgets b
INNER JOIN budget_access ba ON b.id = ba.budget_id
WHERE ba.permission = 'owner'
  AND ba.accepted_at IS NOT NULL

UNION ALL

-- Shared budgets (via budget_access with permission='edit' or 'view')
SELECT
  b.id,
  b.nm,
  b.cur,
  b.ai,
  b."int",
  ba.shared_with_user_id AS viewer_user_id,
  'shared' AS access_type,
  ba.permission
FROM v_budgets b
JOIN budget_access ba ON b.id = ba.budget_id
WHERE ba.permission IN ('edit', 'view')
  AND ba.accepted_at IS NOT NULL
  AND (ba.expires_at IS NULL OR ba.expires_at > NOW());

COMMENT ON VIEW v_user_accessible_budgets IS
  'All budgets accessible to users (owned or shared). NOTE: Ownership determined solely by budget_access.';

-- ============================================================================
-- SEARCH FUNCTIONS
-- ============================================================================

-- Search history items using full-text search with prefix matching
-- Returns all necessary fields including joined item_event_changes data
CREATE OR REPLACE FUNCTION fn_search_history(
  p_user_id UUID,
  p_budget_id UUID,
  p_search_text TEXT,
  p_timezone TEXT DEFAULT 'UTC',
  p_status TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  status CHAR(1),
  created_at TIMESTAMPTZ,
  due_date DATE,
  name TEXT,
  description TEXT,
  amount INTEGER,
  budgeted_amount INTEGER,
  paid_date DATE,
  budget_id UUID,
  item_id UUID,
  "position" INTEGER,
  account_id UUID,
  account_name TEXT,
  category_id UUID,
  category_type CHAR(1),
  category_name TEXT,
  foreground_color TEXT,
  background_color TEXT,
  icon_name TEXT,
  item_hash TEXT,
  account_hash TEXT,
  category_hash TEXT,
  transaction_hash TEXT,
  change_id UUID,
  -- Change data fields
  chg_id UUID,
  chg_budget_id UUID,
  chg_item_id UUID,
  chg_position INTEGER,
  chg_name TEXT,
  chg_description TEXT,
  chg_amount INTEGER,
  chg_pay_on_date DATE,
  chg_paid_date DATE,
  chg_sort_order NUMERIC(15, 8)
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  ts_query tsquery;
BEGIN
  -- Verify user has access to this budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'view') THEN
    RAISE EXCEPTION 'User does not have access to this budget';
  END IF;

  -- Convert search text to tsquery (supports web search syntax: quotes, OR, -)
  ts_query := websearch_to_tsquery('english', p_search_text);

  -- Return matching history items with change data in a single query
  -- Dynamic date formatting: Format created_at in user's timezone for search matching
  RETURN QUERY
  SELECT
    h.id,
    h.status,
    h.created_at,
    h.due_date,
    h.name,
    h.description,
    h.amount,
    h.budgeted_amount,
    h.paid_date,
    h.budget_id,
    h.item_id,
    h."position",
    h.account_id,
    h.account_name,
    h.category_id,
    h.category_type,
    h.category_name,
    h.foreground_color,
    h.background_color,
    h.icon_name,
    h.item_hash,
    h.account_hash,
    h.category_hash,
    h.transaction_hash,
    h.change_id,
    c.id as chg_id,
    c.budget_id as chg_budget_id,
    c.item_id as chg_item_id,
    c."position" as chg_position,
    c.name as chg_name,
    c.description as chg_description,
    c.amount as chg_amount,
    c.pay_on_date as chg_pay_on_date,
    c.paid_date as chg_paid_date,
    c.sort_order as chg_sort_order
  FROM history h
  LEFT JOIN item_event_changes c ON h.change_id = c.id
  WHERE h.budget_id = p_budget_id
    AND (
      -- Full-text search: Combine stored search_text with dynamically formatted created_at date
      -- This allows matching queries with multiple dates (e.g., both due date and action date)
      -- and ensures timezone-aware searching regardless of timezone changes
      (h.search_vector || to_tsvector('english',
        to_char(h.created_at AT TIME ZONE p_timezone, 'YYYY-MM-DD') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'Mon DD, YYYY') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'Month DD, YYYY') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'YYYY') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'Mon') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'Month')
      )) @@ ts_query
    )
    AND (p_status IS NULL OR h.status = p_status)
  ORDER BY
    h.created_at DESC  -- Always sort by date descending, not by search relevance
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;

-- ============================================================================
-- HISTORY RETENTION FUNCTIONS
-- ============================================================================
-- Implements tiered history retention based on user subscription status:
-- - Non-premium users: 1000 records maximum (FIFO)
-- - Premium users: 5 years + current year to date

-- Function to enforce history retention limits
CREATE OR REPLACE FUNCTION fn_enforce_history_retention(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_is_premium BOOLEAN;
  v_records_deleted INTEGER := 0;
  v_retention_cutoff TIMESTAMPTZ;
  v_max_records INTEGER;
  v_current_count INTEGER;
  v_records_to_delete INTEGER;
BEGIN
  -- Check if user has premium access using existing function from 001_shared.sql
  v_is_premium := fn_user_has_premium(p_user_id);

  IF v_is_premium THEN
    -- Premium: Keep 5 years + current year to date
    -- Calculate cutoff: 5 years before January 1st of current year
    v_retention_cutoff := (date_trunc('year', CURRENT_TIMESTAMP) - INTERVAL '5 years')::TIMESTAMPTZ;

    -- Delete records older than cutoff
    DELETE FROM history
    WHERE budget_id = p_budget_id
      AND created_at < v_retention_cutoff;

    GET DIAGNOSTICS v_records_deleted = ROW_COUNT;

  ELSE
    -- Non-premium: Keep maximum 1000 records (FIFO)
    v_max_records := 1000;

    -- Count current records for this budget
    SELECT COUNT(*) INTO v_current_count
    FROM history
    WHERE budget_id = p_budget_id;

    -- If over limit, delete oldest records
    IF v_current_count > v_max_records THEN
      v_records_to_delete := v_current_count - v_max_records;

      -- Delete oldest records by created_at
      DELETE FROM history
      WHERE id IN (
        SELECT id FROM history
        WHERE budget_id = p_budget_id
        ORDER BY created_at ASC
        LIMIT v_records_to_delete
      );

      GET DIAGNOSTICS v_records_deleted = ROW_COUNT;
    END IF;
  END IF;

  RETURN v_records_deleted;
END;
$$;

COMMENT ON FUNCTION fn_enforce_history_retention IS
  'Enforces history retention limits: 1000 records for non-premium, 5 years + current year for premium. Called after each history insert.';

-- Trigger function to enforce retention limits after inserting history
CREATE OR REPLACE FUNCTION fn_trigger_enforce_history_retention()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_user_id UUID;
  v_deleted_count INTEGER;
BEGIN
  -- Get user_id from the budget that owns this history record
  -- Uses budget_access table to find the owner
  SELECT ba.shared_with_user_id INTO v_user_id
  FROM budget_access ba
  WHERE ba.budget_id = NEW.budget_id
    AND ba.permission = 'owner'
    AND ba.accepted_at IS NOT NULL
  LIMIT 1;

  -- If no owner found (shouldn't happen), skip enforcement
  IF v_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Enforce retention limits
  v_deleted_count := fn_enforce_history_retention(v_user_id, NEW.budget_id);

  -- Log if records were deleted (optional)
  IF v_deleted_count > 0 THEN
    RAISE NOTICE 'History retention: Deleted % old records for budget %', v_deleted_count, NEW.budget_id;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION fn_trigger_enforce_history_retention IS
  'Trigger function that enforces history retention after each insert based on budget owner premium status.';

-- Create trigger (must come after function definition)
DROP TRIGGER IF EXISTS trigger_enforce_history_retention ON history;
CREATE TRIGGER trigger_enforce_history_retention
  AFTER INSERT ON history
  FOR EACH ROW
  EXECUTE FUNCTION fn_trigger_enforce_history_retention();

COMMENT ON TRIGGER trigger_enforce_history_retention ON history IS
  'Automatically enforces history retention limits after each insert based on budget owner premium status.';

-- ============================================================================
-- BUDGET FUNCTIONS
-- ============================================================================

-- Update budget (sort_order removed per migration 011)
CREATE OR REPLACE FUNCTION fn_update_budget(
  p_user_id UUID,
  p_budget_id UUID,
  p_name TEXT DEFAULT NULL,
  p_currency TEXT DEFAULT NULL,
  p_is_ai_generated BOOLEAN DEFAULT NULL,
  p_is_integrated_ai BOOLEAN DEFAULT NULL,
  p_share_details_visible_to_all BOOLEAN DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  -- Verify user owns the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Update budget (only updates fields that are provided)
  UPDATE budgets
  SET
    name = COALESCE(p_name, name),
    currency = COALESCE(p_currency, currency),
    is_ai_generated = COALESCE(p_is_ai_generated, is_ai_generated),
    is_integrated_ai = COALESCE(p_is_integrated_ai, is_integrated_ai),
    share_details_visible_to_all = COALESCE(p_share_details_visible_to_all, share_details_visible_to_all),
    updated_at = NOW()
  WHERE id = p_budget_id;
END;
$$;

-- Update user's budget sort order (from migration 011)
-- This does NOT require budget edit permission - it's a user preference
CREATE OR REPLACE FUNCTION fn_update_user_budget_sort(
  p_user_id UUID,
  p_budget_id UUID,
  p_sort_order NUMERIC(15, 8)
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  -- Verify user has access to the budget (view permission is sufficient)
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'view') THEN
    RAISE EXCEPTION 'User does not have access to this budget';
  END IF;

  -- Insert or update the user's sort preference
  INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
  VALUES (p_user_id, p_budget_id, p_sort_order)
  ON CONFLICT (user_id, budget_id)
  DO UPDATE SET
    sort_order = p_sort_order,
    updated_at = NOW();
END;
$$;

-- Delete budget (hard delete with cascading)
-- RULE: Can only delete if user is the ONLY owner (single owner rule)
CREATE OR REPLACE FUNCTION fn_delete_budget(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_owner_count INTEGER;
BEGIN
  -- Verify user owns the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'owner') THEN
    RAISE EXCEPTION 'User does not have permission to delete this budget';
  END IF;

  -- Count accepted owners for this budget
  SELECT COUNT(*) INTO v_owner_count
  FROM budget_access
  WHERE budget_id = p_budget_id
    AND permission = 'owner'
    AND accepted_at IS NOT NULL;

  -- Enforce single owner rule: cannot delete budget with multiple owners
  IF v_owner_count > 1 THEN
    RAISE EXCEPTION 'Cannot delete budget with multiple owners (% owners). Remove your access instead.', v_owner_count
      USING ERRCODE = '23503'; -- foreign_key_violation
  END IF;

  -- Hard delete (cascades to all related data via ON DELETE CASCADE)
  DELETE FROM budgets
  WHERE id = p_budget_id;
END;
$$;

COMMENT ON FUNCTION fn_delete_budget IS
  'Delete a budget. RULE: User must be the ONLY owner. If multiple owners exist, owners must remove themselves individually. Last owner removal triggers automatic budget deletion.';

-- ============================================================================
-- USER BUDGET SORT TRIGGER FUNCTIONS (from migration 010)
-- ============================================================================

-- NOTE: The old trigger on budgets INSERT has been removed because budgets.user_id no longer exists
-- Instead, user_budget_sort entries are created when owner entries are created in budget_access
-- See fn_create_user_budget_sort_on_owner_access() below

-- Automatically add sort record when budget access is granted (including owners)
-- This replaces the old budget creation trigger since budgets.user_id no longer exists
CREATE OR REPLACE FUNCTION fn_create_user_budget_sort_on_owner_access()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  max_sort NUMERIC(15, 8);
BEGIN
  -- Only proceed if access was accepted and recipient user ID is set
  IF NEW.accepted_at IS NOT NULL AND NEW.shared_with_user_id IS NOT NULL THEN
    -- Get max sort_order for the recipient user (default to 0 if none exist)
    SELECT COALESCE(MAX(sort_order), 0) INTO max_sort
    FROM user_budget_sort
    WHERE user_id = NEW.shared_with_user_id;

    -- Create sort record for recipient (append to end of their list)
    INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
    VALUES (NEW.shared_with_user_id, NEW.budget_id, max_sort + 1)
    ON CONFLICT (user_id, budget_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION fn_create_user_budget_sort_on_owner_access IS
  'Automatically create user_budget_sort entry when a user gets access to a budget (via budget_access). Handles both owners and shared users.';

CREATE TRIGGER trigger_create_user_budget_sort_on_owner_access_insert
  AFTER INSERT ON budget_access
  FOR EACH ROW
  EXECUTE FUNCTION fn_create_user_budget_sort_on_owner_access();

CREATE TRIGGER trigger_create_user_budget_sort_on_owner_access_update
  AFTER UPDATE ON budget_access
  FOR EACH ROW
  WHEN (
    NEW.accepted_at IS NOT NULL
    AND NEW.shared_with_user_id IS NOT NULL
    AND (
      OLD.accepted_at IS NULL
      OR OLD.shared_with_user_id IS NULL
    )
  )
  EXECUTE FUNCTION fn_create_user_budget_sort_on_owner_access();

-- Automatically add sort record when subscribing to public budget
CREATE OR REPLACE FUNCTION fn_create_user_budget_sort_on_public_subscribe()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  max_sort NUMERIC(15, 8);
BEGIN
  -- Get max sort_order for this user (default to 0 if none exist)
  SELECT COALESCE(MAX(sort_order), 0) INTO max_sort
  FROM user_budget_sort
  WHERE user_id = NEW.user_id;

  -- Create sort record (append to end of user's list)
  INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
  VALUES (NEW.user_id, NEW.budget_id, max_sort + 1)
  ON CONFLICT (user_id, budget_id) DO NOTHING;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trigger_create_user_budget_sort_on_public_subscribe
  AFTER INSERT ON public_budget_users
  FOR EACH ROW
  EXECUTE FUNCTION fn_create_user_budget_sort_on_public_subscribe();

-- ============================================================================
-- BUDGET SHARING LIMIT (Enforces 100 user maximum for direct sharing)
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_check_budget_share_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_share_count INTEGER;
  v_is_existing_share BOOLEAN;
BEGIN
  -- Check if this is an update to an existing share (by email)
  -- If so, allow it regardless of count (permission updates, etc.)
  SELECT EXISTS(
    SELECT 1 FROM budget_access
    WHERE budget_id = NEW.budget_id
      AND LOWER(shared_with_email) = LOWER(NEW.shared_with_email)
      AND id != COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) INTO v_is_existing_share;

  -- If this is an update to an existing share, allow it
  IF v_is_existing_share THEN
    RETURN NEW;
  END IF;

  -- Count current accepted shares for this budget
  SELECT COUNT(*)::INTEGER INTO v_share_count
  FROM budget_access
  WHERE budget_id = NEW.budget_id
    AND shared_with_user_id IS NOT NULL
    AND accepted_at IS NOT NULL
    AND (expires_at IS NULL OR expires_at > NOW())
    -- Exclude the current record being inserted/updated
    AND id != COALESCE(NEW.id, '00000000-0000-0000-0000-000000000000'::uuid);

  -- Enforce 100 user limit
  IF v_share_count >= 100 THEN
    RAISE EXCEPTION 'Budget sharing limit reached (100 users maximum). For unlimited sharing, convert this budget to a Public Budget. See documentation for details.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION fn_check_budget_share_limit() IS
  'Enforces maximum of 100 accepted shares per budget for performance reasons (SSE broadcast O(n) complexity). For unlimited sharing, use Public Budgets feature instead.';

DROP TRIGGER IF EXISTS trigger_check_budget_share_limit ON budget_access;

CREATE TRIGGER trigger_check_budget_share_limit
  BEFORE INSERT ON budget_access
  FOR EACH ROW
  EXECUTE FUNCTION fn_check_budget_share_limit();

-- ============================================================================
-- ORPHANED BUDGET CLEANUP
-- ============================================================================
-- When the last owner is removed, automatically delete the budget

CREATE OR REPLACE FUNCTION fn_delete_budget_when_last_owner_removed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- If an owner access was deleted, check if budget still has any owners
  IF OLD.permission = 'owner' THEN
    -- Check if any other owners exist for this budget
    IF NOT EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = OLD.budget_id
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
    ) THEN
      -- No more owners, delete the budget (cascades to all related data)
      DELETE FROM budgets WHERE id = OLD.budget_id;
      RAISE NOTICE 'Budget % deleted (no owners remaining)', OLD.budget_id;
    END IF;
  END IF;

  RETURN OLD;
END;
$$;

COMMENT ON FUNCTION fn_delete_budget_when_last_owner_removed IS
  'Automatically delete a budget when the last owner is removed from budget_access';

CREATE TRIGGER trigger_delete_budget_when_last_owner_removed
  AFTER DELETE ON budget_access
  FOR EACH ROW
  EXECUTE FUNCTION fn_delete_budget_when_last_owner_removed();

-- ============================================================================
-- OWNER ACCESS PROTECTION
-- ============================================================================
-- Prevent owners from modifying other accepted owners' access

CREATE OR REPLACE FUNCTION fn_prevent_owner_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_current_user_id UUID;
BEGIN
  -- Safely get current user ID (returns NULL if not set or empty)
  BEGIN
    v_current_user_id := current_setting('app.user_id', true)::uuid;
  EXCEPTION
    WHEN OTHERS THEN
      v_current_user_id := NULL;
  END;

  -- Allow self-modification (user removing/updating their own access)
  IF OLD.shared_with_user_id IS NOT NULL
     AND v_current_user_id IS NOT NULL
     AND OLD.shared_with_user_id = v_current_user_id THEN
    RETURN COALESCE(NEW, OLD); -- Return NEW for UPDATE, OLD for DELETE
  END IF;

  -- Allow modification of pending invitations (accepted_at IS NULL)
  -- Any owner can manage pending owner invitations
  IF OLD.accepted_at IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Block modification of other accepted owners
  -- Once an owner invitation is accepted, only the owner themselves can modify it
  IF OLD.permission = 'owner' AND OLD.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot modify another owner''s access. Owners have equal rights.'
      USING ERRCODE = 'P0001'; -- raise_exception
  END IF;

  -- Allow modification of non-owners (edit, view permissions)
  RETURN COALESCE(NEW, OLD);
END;
$$;

COMMENT ON FUNCTION fn_prevent_owner_modification IS
  'Prevents owners from modifying other accepted owners'' access. Allows self-modification and modification of pending invitations.';

-- Trigger for UPDATE operations (changing permission, etc.)
CREATE TRIGGER trigger_prevent_owner_modification_update
  BEFORE UPDATE ON budget_access
  FOR EACH ROW
  WHEN (OLD.permission = 'owner' OR NEW.permission = 'owner')
  EXECUTE FUNCTION fn_prevent_owner_modification();

-- Trigger for DELETE operations (removing access)
CREATE TRIGGER trigger_prevent_owner_modification_delete
  BEFORE DELETE ON budget_access
  FOR EACH ROW
  WHEN (OLD.permission = 'owner')
  EXECUTE FUNCTION fn_prevent_owner_modification();

-- ============================================================================
-- PUBLIC BUDGET FUNCTIONS
-- ============================================================================

-- Add public budget to user's list
CREATE OR REPLACE FUNCTION fn_add_public_budget(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
  v_subscription_id UUID;
  v_is_public BOOLEAN;
  v_is_owner BOOLEAN;
BEGIN
  -- Check if budget exists and is public
  SELECT is_public INTO v_is_public
  FROM budgets
  WHERE id = p_budget_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Budget not found';
  END IF;

  IF NOT v_is_public THEN
    RAISE EXCEPTION 'Budget is not public';
  END IF;

  -- Check if user is an owner (owners don't need to add their own budget)
  -- NOTE: Changed from budgets.user_id to budget_access check
  SELECT EXISTS(
    SELECT 1 FROM budget_access
    WHERE budget_id = p_budget_id
      AND shared_with_user_id = p_user_id
      AND permission = 'owner'
      AND accepted_at IS NOT NULL
  ) INTO v_is_owner;

  IF v_is_owner THEN
    RAISE EXCEPTION 'Budget owners cannot add their own budgets';
  END IF;

  -- Create or update subscription
  INSERT INTO public_budget_users (budget_id, user_id)
  VALUES (p_budget_id, p_user_id)
  ON CONFLICT (budget_id, user_id)
  DO UPDATE SET
    subscribed_at = NOW(),
    updated_at = NOW()
  RETURNING id INTO v_subscription_id;

  RETURN v_subscription_id;
END;
$$;

COMMENT ON FUNCTION fn_add_public_budget IS
  'Add a public budget to user''s list. Validates that budget is public and user is not an owner (via budget_access).';

-- Remove public budget from user's list
CREATE OR REPLACE FUNCTION fn_remove_public_budget(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
DECLARE
  v_deleted BOOLEAN;
BEGIN
  DELETE FROM public_budget_users
  WHERE budget_id = p_budget_id
    AND user_id = p_user_id;

  v_deleted := FOUND;
  RETURN v_deleted;
END;
$$;

COMMENT ON FUNCTION fn_remove_public_budget IS
  'Remove a public budget from user''s list. Returns true if entry was deleted.';

-- Get user count for a public budget
CREATE OR REPLACE FUNCTION fn_get_public_budget_user_count(
  p_budget_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  SELECT COUNT(*)::INTEGER INTO v_count
  FROM public_budget_users
  WHERE budget_id = p_budget_id;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION fn_get_public_budget_user_count IS
  'Get the number of users who have added a public budget to their list.';

-- ============================================================================
-- ROW-LEVEL SECURITY POLICIES
-- ============================================================================
-- FORCE ROW LEVEL SECURITY ensures policies apply even to table owners
-- (critical for integration tests and preventing security bypasses)

-- Enable RLS on budget tables
ALTER TABLE budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE budgets FORCE ROW LEVEL SECURITY;
ALTER TABLE user_budget_sort ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_budget_sort FORCE ROW LEVEL SECURITY;
ALTER TABLE budget_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_access FORCE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts FORCE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories FORCE ROW LEVEL SECURITY;
ALTER TABLE items ENABLE ROW LEVEL SECURITY;
ALTER TABLE items FORCE ROW LEVEL SECURITY;
ALTER TABLE item_deleted_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_deleted_positions FORCE ROW LEVEL SECURITY;
ALTER TABLE item_resolved_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_resolved_positions FORCE ROW LEVEL SECURITY;
ALTER TABLE schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedules FORCE ROW LEVEL SECURITY;
ALTER TABLE schedule_monthly_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_monthly_dates FORCE ROW LEVEL SECURITY;
ALTER TABLE schedule_weekdays ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_weekdays FORCE ROW LEVEL SECURITY;
ALTER TABLE item_event_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_event_changes FORCE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE transaction_hashes ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_hashes FORCE ROW LEVEL SECURITY;
ALTER TABLE history ENABLE ROW LEVEL SECURITY;
ALTER TABLE history FORCE ROW LEVEL SECURITY;
ALTER TABLE history_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE history_transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE public_budget_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public_budget_users FORCE ROW LEVEL SECURITY;

-- Budgets (owned or shared)
-- NOTE: budgets.user_id removed - ownership determined by budget_access table
CREATE POLICY "Users view accessible budgets" ON budgets
  FOR SELECT
  USING (
    -- Budget is public (allows unauthenticated access)
    is_public = true
    -- OR user has access via budget_access or public subscription
    OR fn_user_can_access_budget(current_user_id(), budgets.id, 'view'::text)
  );

COMMENT ON POLICY "Users view accessible budgets" ON budgets IS
  'Allows users to view budgets they own (via budget_access), budgets shared with them, or public budgets';

CREATE POLICY "Users insert budgets" ON budgets
  FOR INSERT
  WITH CHECK (true); -- Any authenticated user can create budgets

COMMENT ON POLICY "Users insert budgets" ON budgets IS
  'Any authenticated user can create budgets. Ownership is established by creating an owner entry in budget_access.';

CREATE POLICY "Users update accessible budgets" ON budgets
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), id, 'edit')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), id, 'edit')));

CREATE POLICY "Budget owners delete budgets" ON budgets
  FOR DELETE
  USING (fn_user_can_access_budget(current_user_id(), id, 'owner'));

COMMENT ON POLICY "Budget owners delete budgets" ON budgets IS
  'Only users with owner permission (via budget_access) can delete budgets';

-- User budget sort
CREATE POLICY "Users view own budget sort" ON user_budget_sort
  FOR SELECT
  USING (user_id = current_user_id());

CREATE POLICY "Users insert own budget sort" ON user_budget_sort
  FOR INSERT
  WITH CHECK (user_id = current_user_id());

CREATE POLICY "Users update own budget sort" ON user_budget_sort
  FOR UPDATE
  USING (user_id = current_user_id())
  WITH CHECK (user_id = current_user_id());

CREATE POLICY "Users delete own budget sort" ON user_budget_sort
  FOR DELETE
  USING (user_id = current_user_id());

-- Budget shares (can view shares for accessible budgets)
CREATE POLICY "Users view budget shares" ON budget_access
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'view')));

CREATE POLICY "Owners manage budget shares" ON budget_access
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'owner')));

CREATE POLICY "Owners update budget shares" ON budget_access
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'owner')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'owner')));

CREATE POLICY "Owners delete budget shares" ON budget_access
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'owner')));

-- Accounts
CREATE POLICY "Users view accessible accounts" ON accounts
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'view')));

CREATE POLICY "Users insert accounts" ON accounts
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

CREATE POLICY "Users update accounts" ON accounts
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

CREATE POLICY "Users delete accounts" ON accounts
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

-- Categories
CREATE POLICY "Users view accessible categories" ON categories
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'view')));

CREATE POLICY "Users insert categories" ON categories
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

CREATE POLICY "Users update categories" ON categories
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

CREATE POLICY "Users delete categories" ON categories
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

-- Items
CREATE POLICY "Users view accessible items" ON items
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'view')));

CREATE POLICY "Users insert items" ON items
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

CREATE POLICY "Users update items" ON items
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

CREATE POLICY "Users delete items" ON items
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

-- Item deleted positions
CREATE POLICY "Users view item deleted positions" ON item_deleted_positions
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'view')));

CREATE POLICY "Users insert item deleted positions" ON item_deleted_positions
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

CREATE POLICY "Users delete item deleted positions" ON item_deleted_positions
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

-- Item resolved positions
CREATE POLICY "Users view item resolved positions" ON item_resolved_positions
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'view')));

CREATE POLICY "Users insert item resolved positions" ON item_resolved_positions
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

CREATE POLICY "Users delete item resolved positions" ON item_resolved_positions
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

-- Schedules
CREATE POLICY "Users view accessible schedules" ON schedules
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'view')));

CREATE POLICY "Users insert schedules" ON schedules
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

CREATE POLICY "Users update schedules" ON schedules
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

CREATE POLICY "Users delete schedules" ON schedules
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

-- Schedule monthly dates
CREATE POLICY "Users view schedule monthly dates" ON schedule_monthly_dates
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = (SELECT item_id FROM schedules WHERE id = schedule_id)), 'view')));

CREATE POLICY "Users insert schedule monthly dates" ON schedule_monthly_dates
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = (SELECT item_id FROM schedules WHERE id = schedule_id)), 'edit')));

CREATE POLICY "Users delete schedule monthly dates" ON schedule_monthly_dates
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = (SELECT item_id FROM schedules WHERE id = schedule_id)), 'edit')));

-- Schedule weekdays
CREATE POLICY "Users view schedule weekdays" ON schedule_weekdays
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = (SELECT item_id FROM schedules WHERE id = schedule_id)), 'view')));

CREATE POLICY "Users insert schedule weekdays" ON schedule_weekdays
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = (SELECT item_id FROM schedules WHERE id = schedule_id)), 'edit')));

CREATE POLICY "Users delete schedule weekdays" ON schedule_weekdays
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = (SELECT item_id FROM schedules WHERE id = schedule_id)), 'edit')));

-- Item event changes
CREATE POLICY "Users view accessible changes" ON item_event_changes
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'view')));

CREATE POLICY "Users insert changes" ON item_event_changes
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

CREATE POLICY "Users update changes" ON item_event_changes
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

CREATE POLICY "Users delete changes" ON item_event_changes
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

-- Transactions (updated RLS for new schema from migration 004)
CREATE POLICY "Users view accessible transactions" ON transactions
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'view')));

CREATE POLICY "Users insert transactions" ON transactions
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

CREATE POLICY "Users update transactions" ON transactions
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

CREATE POLICY "Users delete transactions" ON transactions
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

-- Transaction hashes
CREATE POLICY "Users view transaction hashes" ON transaction_hashes
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'view')));

CREATE POLICY "Users insert transaction hashes" ON transaction_hashes
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

CREATE POLICY "Users delete transaction hashes" ON transaction_hashes
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM items WHERE id = item_id), 'edit')));

-- History
CREATE POLICY "Users view accessible history" ON history
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'view')));

CREATE POLICY "Users insert history" ON history
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'edit')));

-- History transactions (from migration 012)
CREATE POLICY "Users view accessible history_transactions" ON history_transactions
  FOR SELECT
  USING (
    history_id IN (
      SELECT h.id FROM history h
      WHERE (SELECT fn_user_can_access_budget(current_user_id(), h.budget_id, 'view'))
    )
  );

CREATE POLICY "Users insert accessible history_transactions" ON history_transactions
  FOR INSERT
  WITH CHECK (
    history_id IN (
      SELECT h.id FROM history h
      WHERE (SELECT fn_user_can_access_budget(current_user_id(), h.budget_id, 'edit'))
    )
  );

CREATE POLICY "Users delete accessible history_transactions" ON history_transactions
  FOR DELETE
  USING (
    history_id IN (
      SELECT h.id FROM history h
      WHERE (SELECT fn_user_can_access_budget(current_user_id(), h.budget_id, 'edit'))
    )
  );

-- Public budget users
CREATE POLICY "Users view own public budget subscriptions" ON public_budget_users
  FOR SELECT
  USING (user_id = current_user_id());

CREATE POLICY "Users insert own public budget subscriptions" ON public_budget_users
  FOR INSERT
  WITH CHECK (user_id = current_user_id());

CREATE POLICY "Users delete own public budget subscriptions" ON public_budget_users
  FOR DELETE
  USING (user_id = current_user_id());

CREATE POLICY "Budget owners view public budget subscriptions" ON public_budget_users
  FOR SELECT
  USING (
    EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = public_budget_users.budget_id
        AND shared_with_user_id = current_user_id()
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
    )
  );

COMMENT ON POLICY "Budget owners view public budget subscriptions" ON public_budget_users IS
  'Budget owners (via budget_access) can view who has subscribed to their public budgets';

-- Index for RLS performance on budget_access
CREATE INDEX IF NOT EXISTS idx_budget_access_access ON budget_access(budget_id, shared_with_user_id, accepted_at)
  WHERE accepted_at IS NOT NULL;

-- Index for shared budgets composite lookup
CREATE INDEX IF NOT EXISTS idx_shares_user_budget
ON budget_access(shared_with_user_id, budget_id)
WHERE shared_with_user_id IS NOT NULL;
