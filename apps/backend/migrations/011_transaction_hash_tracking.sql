-- ============================================================================
-- TRANSACTION HASH TRACKING FOR UNDO SUPPORT
-- ============================================================================
-- This migration adds hash columns to transactions and history_transactions
-- tables to enable proper undo functionality for deleted events with bank
-- transactions.
--
-- Problem being solved:
-- When bank transactions are matched to events, a deduplication hash (SHA256
-- of raw CSV line) is stored in transaction_hashes. When events are DELETED,
-- these hashes are removed to allow re-matching. However, when undoing a
-- deletion, we couldn't restore the original hashes because we only stored
-- parsed transaction fields, not the original hash.
--
-- Solution:
-- Store the hash with the transaction itself, so it can be:
-- 1. Archived to history_transactions when resolved/deleted
-- 2. Restored to transaction_hashes when undoing a deletion
-- 3. Used for conflict detection (check if hash was re-matched elsewhere)

-- Add hash column to transactions table
-- Nullable because manual transactions don't have hashes
ALTER TABLE transactions
ADD COLUMN IF NOT EXISTS hash VARCHAR(64);

-- Add index for hash lookups
CREATE INDEX IF NOT EXISTS idx_transactions_hash
ON transactions(hash)
WHERE hash IS NOT NULL;

-- Add hash column to history_transactions table
-- Nullable because manual transactions and old archived transactions don't have hashes
ALTER TABLE history_transactions
ADD COLUMN IF NOT EXISTS hash VARCHAR(64);

-- Add index for hash lookups in history
CREATE INDEX IF NOT EXISTS idx_history_transactions_hash
ON history_transactions(hash)
WHERE hash IS NOT NULL;

-- Add comments explaining the columns
COMMENT ON COLUMN transactions.hash IS
'SHA256 hash of original raw CSV line for bank-reconciled transactions. Used for deduplication and undo support. NULL for manual transactions.';

COMMENT ON COLUMN history_transactions.hash IS
'SHA256 hash copied from transactions when archived. Used to restore transaction_hashes when undoing deletions. NULL for manual transactions and legacy archived data.';
