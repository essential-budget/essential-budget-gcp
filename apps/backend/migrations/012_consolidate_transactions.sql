-- Migration 012: Consolidate transactions and history_transactions tables
--
-- Previously, when resolving an item event:
--   1. Transactions were COPIED to history_transactions
--   2. Transactions were DELETED from transactions table
--   3. On undo, transactions were COPIED back and history_transactions was deleted (CASCADE)
--
-- This is inconsistent with item_event_changes which uses an in_history flag.
-- It also requires moving data between tables which is slower and more error-prone.
--
-- New approach (consistent with item_event_changes):
--   1. Add in_history flag and history_id to transactions table
--   2. When resolving: UPDATE transactions SET in_history = true, history_id = ?
--   3. When undoing: UPDATE transactions SET in_history = false, history_id = NULL
--   4. Active transaction queries filter WHERE in_history = false
--   5. History transaction queries filter WHERE in_history = true AND history_id = ?

-- ============================================================================
-- STEP 1: Add new columns to transactions table
-- ============================================================================

-- Add in_history flag (matches item_event_changes pattern)
ALTER TABLE transactions
ADD COLUMN in_history BOOLEAN NOT NULL DEFAULT false;

-- Add history_id to link archived transactions to their history record
-- CASCADE ensures transactions are cleaned up when history is deleted
ALTER TABLE transactions
ADD COLUMN history_id UUID REFERENCES history(id) ON DELETE CASCADE;

-- ============================================================================
-- STEP 2: Migrate existing data from history_transactions
-- ============================================================================

-- Copy all history_transactions to transactions with in_history = true
-- Note: We need to handle the unique constraint which includes (item_id, position, date, amount, description)
-- History transactions should not conflict since original transactions were deleted

INSERT INTO transactions (item_id, position, amount, date, description, source, hash, in_history, history_id, created_at)
SELECT
  item_id,
  position,
  amount,
  date,
  description,
  source,
  hash,
  true,  -- in_history = true for archived transactions
  history_id,
  created_at
FROM history_transactions;

-- ============================================================================
-- STEP 3: Create indexes for new query patterns
-- ============================================================================

-- Partial index for active transactions (most common query pattern)
-- This optimizes: WHERE in_history = false
CREATE INDEX idx_transactions_active ON transactions(item_id, position)
WHERE in_history = false;

-- Index for history queries: WHERE history_id = ?
CREATE INDEX idx_transactions_history_id ON transactions(history_id)
WHERE history_id IS NOT NULL;

-- ============================================================================
-- STEP 4: Drop the old history_transactions table
-- ============================================================================

-- Drop indexes first (they'll be dropped with the table, but being explicit)
DROP INDEX IF EXISTS idx_history_transactions_history_id;
DROP INDEX IF EXISTS idx_history_transactions_item_pos;
DROP INDEX IF EXISTS idx_history_transactions_date;
DROP INDEX IF EXISTS idx_history_transactions_source;
DROP INDEX IF EXISTS idx_history_transactions_hash;

-- Drop the table
DROP TABLE history_transactions;

-- ============================================================================
-- STEP 5: Add comments
-- ============================================================================

COMMENT ON COLUMN transactions.in_history IS 'True when transaction is archived (event resolved/deleted). Same pattern as item_event_changes.in_history';
COMMENT ON COLUMN transactions.history_id IS 'Links to history record when archived. CASCADE deletes transactions when history is deleted (cleanup or undo)';

-- ============================================================================
-- NOTES:
-- ============================================================================
--
-- Query pattern changes:
--
-- BEFORE (active transactions):
--   SELECT * FROM transactions WHERE item_id = ? AND position = ?
--
-- AFTER (active transactions):
--   SELECT * FROM transactions WHERE item_id = ? AND position = ? AND in_history = false
--
-- BEFORE (history transactions):
--   SELECT * FROM history_transactions WHERE history_id = ?
--
-- AFTER (history transactions):
--   SELECT * FROM transactions WHERE history_id = ? AND in_history = true
--
-- Operation changes:
--
-- BEFORE (archiving transactions):
--   INSERT INTO history_transactions SELECT ... FROM transactions WHERE ...
--   DELETE FROM transactions WHERE ...
--
-- AFTER (archiving transactions):
--   UPDATE transactions SET in_history = true, history_id = ? WHERE ...
--
-- BEFORE (restoring transactions):
--   INSERT INTO transactions SELECT ... FROM history_transactions WHERE ...
--   DELETE FROM history_transactions WHERE ... (or CASCADE from history delete)
--
-- AFTER (restoring transactions):
--   UPDATE transactions SET in_history = false, history_id = NULL WHERE ...
