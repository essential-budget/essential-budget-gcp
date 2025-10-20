-- Migration 014: Add source field to history_transactions table
-- Preserves transaction source when archiving transactions to history
-- Required for conflict detection when undoing deletions

-- Add source column to history_transactions table
ALTER TABLE history_transactions
ADD COLUMN source transaction_source NOT NULL DEFAULT 'manual';

-- Add index for querying by source
CREATE INDEX idx_history_transactions_source ON history_transactions(source);

-- Comment for documentation
COMMENT ON COLUMN history_transactions.source IS 'Source of archived transaction: manual (user-entered) or bank-reconciled (matched from bank statement)';
