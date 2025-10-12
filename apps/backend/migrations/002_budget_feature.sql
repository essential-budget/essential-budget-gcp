-- ============================================================================
-- BUDGET MANAGEMENT FEATURE
-- ============================================================================
-- This migration contains all database objects for the budget management feature:
-- - Budget creation and sharing
-- - Accounts and categories
-- - Budget items with schedules
-- - Item event changes and transactions
-- - History tracking for resolved/deleted items
-- - Full-text search for history
-- - Row-level security policies

-- ============================================================================
-- TABLES
-- ============================================================================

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

-- Budget sharing constraint (prevent duplicate shares)
ALTER TABLE budget_shares
ADD CONSTRAINT unique_budget_share
UNIQUE (budget_id, shared_with_email);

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

-- Full-text search index using GIN for efficient text search
CREATE INDEX idx_history_search ON history USING GIN(search_vector);

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- Apply update triggers (using fn_trigger_update_updated_at from 001_initial_schema.sql)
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

-- Function to check if user has access to budget (ownership or sharing)
-- STABLE: Result won't change within transaction (enables RLS query optimization)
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
BEGIN
  -- Check if user owns the budget
  SELECT EXISTS(
    SELECT 1 FROM budgets
    WHERE id = p_budget_id AND user_id = p_user_id
  ) INTO v_has_access;

  IF v_has_access THEN
    RETURN TRUE;
  END IF;

  -- Check if budget is shared with user
  IF p_required_permission = 'view' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_shares
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  ELSIF p_required_permission = 'edit' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_shares
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND permission IN ('edit', 'owner')
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  ELSIF p_required_permission = 'owner' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_shares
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

-- View for budgets with field mappings
CREATE OR REPLACE VIEW v_budgets AS
SELECT
  b.id AS id,
  b.user_id AS usr,
  b.name AS nm,
  b.currency AS cur,
  b.sort_order AS sort,
  b.is_ai_generated AS ai,
  b.is_integrated_ai AS "int"
FROM budgets b;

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

  -- Transactions array
  (SELECT json_agg(
    json_build_object(
      'id', t.id,
      'amount', t.amount,
      'date', t.date,
      'description', t.description
    ) ORDER BY t.date
  ) FROM transactions t
   WHERE t.item_event_change_id = iec.id) AS txs

FROM item_event_changes iec
WHERE iec.is_in_history = false; -- Only show active changes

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
CREATE OR REPLACE VIEW v_budget_shares AS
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

FROM budget_shares bs
JOIN budgets b ON bs.budget_id = b.id
JOIN users u ON bs.shared_by_user_id = u.id;

-- View for user's accessible budgets (owned or shared)
CREATE OR REPLACE VIEW v_user_accessible_budgets AS
SELECT
  b.id,
  b.usr,
  b.nm,
  b.cur,
  b.sort,
  b.ai,
  b."int",
  u.id AS viewer_user_id,
  'owner' AS access_type,
  'admin' AS permission
FROM v_budgets b
JOIN users u ON b.usr = u.id

UNION ALL

SELECT
  b.id,
  b.usr,
  b.nm,
  b.cur,
  b.sort,
  b.ai,
  b."int",
  bs.shared_with_user_id AS viewer_user_id,
  'shared' AS access_type,
  bs.permission
FROM v_budgets b
JOIN budget_shares bs ON b.id = bs.budget_id
WHERE bs.accepted_at IS NOT NULL
  AND (bs.expires_at IS NULL OR bs.expires_at > NOW());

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
-- BUDGET FUNCTIONS
-- ============================================================================

-- Update budget
CREATE OR REPLACE FUNCTION fn_update_budget(
  p_user_id UUID,
  p_budget_id UUID,
  p_name TEXT DEFAULT NULL,
  p_currency TEXT DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  -- Verify user owns the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Update budget
  UPDATE budgets
  SET
    name = COALESCE(p_name, name),
    currency = COALESCE(p_currency, currency),
    updated_at = NOW()
  WHERE id = p_budget_id;
END;
$$;

-- Delete budget (hard delete with cascading)
CREATE OR REPLACE FUNCTION fn_delete_budget(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  -- Verify user owns the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'owner') THEN
    RAISE EXCEPTION 'User does not have permission to delete this budget';
  END IF;

  -- Hard delete (cascades to all related data via ON DELETE CASCADE)
  DELETE FROM budgets
  WHERE id = p_budget_id;
END;
$$;

-- Reorder budgets
CREATE OR REPLACE FUNCTION fn_reorder_budgets(
  p_user_id UUID,
  p_budget_ids UUID[]
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_budget_id UUID;
  v_index INTEGER := 0;
BEGIN
  FOREACH v_budget_id IN ARRAY p_budget_ids
  LOOP
    UPDATE budgets
    SET sort_order = v_index, updated_at = NOW()
    WHERE id = v_budget_id AND user_id = p_user_id;

    v_index := v_index + 1;
  END LOOP;
END;
$$;

-- ============================================================================
-- ROW-LEVEL SECURITY POLICIES
-- ============================================================================

-- Enable RLS on budget tables
ALTER TABLE budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE budget_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE items ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_deleted_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_resolved_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_monthly_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE schedule_weekdays ENABLE ROW LEVEL SECURITY;
ALTER TABLE item_event_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE transaction_hashes ENABLE ROW LEVEL SECURITY;
ALTER TABLE history ENABLE ROW LEVEL SECURITY;

-- Budgets (owned or shared)
CREATE POLICY "Users view accessible budgets" ON budgets
  FOR SELECT
  USING (
    user_id = current_user_id() OR
    (SELECT fn_user_can_access_budget(current_user_id(), id, 'view'))
  );

CREATE POLICY "Users insert own budgets" ON budgets
  FOR INSERT
  WITH CHECK (user_id = current_user_id());

CREATE POLICY "Users update accessible budgets" ON budgets
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), id, 'edit')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), id, 'edit')));

CREATE POLICY "Users delete own budgets" ON budgets
  FOR DELETE
  USING (user_id = current_user_id());

-- Budget shares (can view shares for accessible budgets)
CREATE POLICY "Users view budget shares" ON budget_shares
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'view')));

CREATE POLICY "Owners manage budget shares" ON budget_shares
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'owner')));

CREATE POLICY "Owners update budget shares" ON budget_shares
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'owner')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), budget_id, 'owner')));

CREATE POLICY "Owners delete budget shares" ON budget_shares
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

-- Transactions
CREATE POLICY "Users view accessible transactions" ON transactions
  FOR SELECT
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM item_event_changes WHERE id = item_event_change_id), 'view')));

CREATE POLICY "Users insert transactions" ON transactions
  FOR INSERT
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM item_event_changes WHERE id = item_event_change_id), 'edit')));

CREATE POLICY "Users update transactions" ON transactions
  FOR UPDATE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM item_event_changes WHERE id = item_event_change_id), 'edit')))
  WITH CHECK ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM item_event_changes WHERE id = item_event_change_id), 'edit')));

CREATE POLICY "Users delete transactions" ON transactions
  FOR DELETE
  USING ((SELECT fn_user_can_access_budget(current_user_id(), (SELECT budget_id FROM item_event_changes WHERE id = item_event_change_id), 'edit')));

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

-- Index for RLS performance on budget_shares
CREATE INDEX IF NOT EXISTS idx_budget_shares_access ON budget_shares(budget_id, shared_with_user_id, accepted_at)
  WHERE accepted_at IS NOT NULL;

-- Index for shared budgets composite lookup
CREATE INDEX IF NOT EXISTS idx_shares_user_budget
ON budget_shares(shared_with_user_id, budget_id)
WHERE shared_with_user_id IS NOT NULL;
