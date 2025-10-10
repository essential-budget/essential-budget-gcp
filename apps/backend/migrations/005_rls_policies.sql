-- Migration: Implement Row-Level Security (RLS) Policies
-- Layer 3 of Three-Layer Defense Architecture
--
-- Architecture:
-- - Layer 1: Route middleware (requireBudgetAccess)
-- - Layer 2: Repository guards (executeWithBudgetAccess)
-- - Layer 3: Database RLS policies (this migration)
--
-- All three layers use fn_user_can_access_budget() for authorization.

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

-- Note: fn_user_can_access_budget is already STABLE in migration 002_functions.sql
-- No need to recreate it here

-- ============================================================================
-- STEP 2: Enable RLS on All Tables
-- ============================================================================

-- User-scoped tables (simple ownership check)
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE receipt_items ENABLE ROW LEVEL SECURITY;

-- Budget-scoped tables (use fn_user_can_access_budget)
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

-- User settings
CREATE POLICY "Users view own settings" ON user_settings
  FOR SELECT
  USING (user_id = current_user_id());

CREATE POLICY "Users insert own settings" ON user_settings
  FOR INSERT
  WITH CHECK (user_id = current_user_id());

CREATE POLICY "Users update own settings" ON user_settings
  FOR UPDATE
  USING (user_id = current_user_id())
  WITH CHECK (user_id = current_user_id());

-- Email preferences
CREATE POLICY "Users view own email prefs" ON email_preferences
  FOR SELECT
  USING (user_id = current_user_id());

CREATE POLICY "Users insert own email prefs" ON email_preferences
  FOR INSERT
  WITH CHECK (user_id = current_user_id());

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

-- Receipts
CREATE POLICY "Users view own receipts" ON receipts
  FOR SELECT
  USING (user_id = current_user_id());

CREATE POLICY "Users insert own receipts" ON receipts
  FOR INSERT
  WITH CHECK (user_id = current_user_id());

CREATE POLICY "Users update own receipts" ON receipts
  FOR UPDATE
  USING (user_id = current_user_id())
  WITH CHECK (user_id = current_user_id());

CREATE POLICY "Users delete own receipts" ON receipts
  FOR DELETE
  USING (user_id = current_user_id());

-- Receipt items (linked to receipts)
CREATE POLICY "Users view own receipt items" ON receipt_items
  FOR SELECT
  USING ((SELECT user_id FROM receipts WHERE id = receipt_id) = current_user_id());

CREATE POLICY "Users insert own receipt items" ON receipt_items
  FOR INSERT
  WITH CHECK ((SELECT user_id FROM receipts WHERE id = receipt_id) = current_user_id());

CREATE POLICY "Users update own receipt items" ON receipt_items
  FOR UPDATE
  USING ((SELECT user_id FROM receipts WHERE id = receipt_id) = current_user_id())
  WITH CHECK ((SELECT user_id FROM receipts WHERE id = receipt_id) = current_user_id());

CREATE POLICY "Users delete own receipt items" ON receipt_items
  FOR DELETE
  USING ((SELECT user_id FROM receipts WHERE id = receipt_id) = current_user_id());

-- ============================================================================
-- STEP 4: Budget-Scoped RLS Policies (Use fn_user_can_access_budget)
-- ============================================================================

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

-- ============================================================================
-- STEP 5: Create Indexes for RLS Performance
-- ============================================================================

-- Note: Most indexes already exist in migration 001_initial_schema.sql
-- Only creating new indexes needed specifically for RLS queries

-- Composite index for RLS access checks on budget_shares
-- Different from idx_shares_user_budget (shared_with_user_id, budget_id) in 001
-- This index optimizes "check if user has accepted access to budget" queries
CREATE INDEX IF NOT EXISTS idx_budget_shares_access ON budget_shares(budget_id, shared_with_user_id, accepted_at)
  WHERE accepted_at IS NOT NULL;

-- ============================================================================
-- VERIFICATION
-- ============================================================================

-- Verify RLS is enabled on all tables
DO $$
DECLARE
  v_table_count INTEGER;
  v_rls_count INTEGER;
BEGIN
  -- Count total tables we enabled RLS on
  SELECT 28 INTO v_table_count;

  -- Count tables with RLS actually enabled
  SELECT COUNT(*) INTO v_rls_count
  FROM pg_tables t
  JOIN pg_class c ON c.relname = t.tablename
  WHERE t.schemaname = 'public'
    AND c.relrowsecurity = true
    AND t.tablename IN (
      'users', 'user_settings', 'email_preferences', 'subscriptions',
      'ai_sessions', 'ai_messages', 'ai_usage', 'receipts', 'receipt_items',
      'budgets', 'budget_shares', 'accounts', 'categories', 'items',
      'item_deleted_positions', 'item_resolved_positions',
      'schedules', 'schedule_monthly_dates', 'schedule_weekdays',
      'item_event_changes', 'transactions', 'transaction_hashes', 'history'
    );

  IF v_rls_count < v_table_count THEN
    RAISE WARNING 'RLS verification: Expected % tables with RLS, found %', v_table_count, v_rls_count;
  ELSE
    RAISE NOTICE 'RLS verification: Successfully enabled RLS on % tables', v_rls_count;
  END IF;

  -- Note: fn_user_can_access_budget STABLE check is in migration 002
  -- No need to verify here since it's defined as STABLE from the start
END $$;
