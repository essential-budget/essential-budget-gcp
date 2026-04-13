-- Migration 043: Add missing indexes for Plaid tables at scale
-- Optimized for 5M MAU with estimated:
--   - 1M Plaid users (20% adoption)
--   - 3M plaid_items (avg 3 banks per user)
--   - 9M plaid_accounts (avg 3 accounts per item)
--   - 3B+ plaid_synced_transactions (avg 500 tx per account over time)
--   - 100M+ plaid_recurring_streams
--
-- Note: Using regular CREATE INDEX (not CONCURRENTLY) because migrations run
-- in transactions. For production with large tables, consider running these
-- indexes manually with CONCURRENTLY during low-traffic periods.

-- ============================================================================
-- plaid_items indexes
-- ============================================================================

-- Index on item_id for webhook lookups (every Plaid webhook hits this)
-- Plaid sends webhooks for transactions, auth changes, item updates, etc.
-- At scale: millions of webhook calls per day
CREATE INDEX IF NOT EXISTS idx_plaid_items_item_id
  ON plaid_items(item_id);

-- Composite index for finding items by status per user
-- Used for: "show me accounts needing re-authentication"
-- Replaces the less useful standalone status index
DROP INDEX IF EXISTS idx_plaid_items_status;
CREATE INDEX IF NOT EXISTS idx_plaid_items_user_status
  ON plaid_items(user_id, status);

-- ============================================================================
-- plaid_synced_transactions indexes
-- ============================================================================

-- Index on plaid_transaction_id for deletion operations
-- removeSyncedTransactions() uses: WHERE plaid_transaction_id = ANY(?)
-- Without this index, deletion scans billions of rows
-- CRITICAL for performance at scale
CREATE INDEX IF NOT EXISTS idx_plaid_synced_tx_transaction_id
  ON plaid_synced_transactions(plaid_transaction_id);

-- Composite index for paginated date-range queries per account
-- Common pattern: "show recent transactions for account X"
-- Replaces standalone date index which is less useful
DROP INDEX IF EXISTS idx_plaid_synced_tx_date;
CREATE INDEX IF NOT EXISTS idx_plaid_synced_tx_account_date
  ON plaid_synced_transactions(plaid_account_id, date DESC);

-- ============================================================================
-- plaid_recurring_streams indexes
-- ============================================================================

-- Composite index for the common query pattern:
-- "get active outflow streams for display"
-- Optimizes: WHERE stream_type = 'outflow' AND is_active = true AND status IN (...)
-- The existing partial index is good but this covers the full query pattern
CREATE INDEX IF NOT EXISTS idx_plaid_recurring_streams_outflow_active
  ON plaid_recurring_streams(plaid_account_id, predicted_next_date)
  WHERE stream_type = 'outflow' AND is_active = true AND status IN ('MATURE', 'EARLY_DETECTION');
