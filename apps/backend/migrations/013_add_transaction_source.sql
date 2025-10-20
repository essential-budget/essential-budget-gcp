-- Migration 013: Add source field to transactions table
-- Tracks whether transaction was manually entered or bank-reconciled
-- Enables smart hash deletion and conflict detection on undo

-- Create enum for transaction source
CREATE TYPE transaction_source AS ENUM ('manual', 'bank-reconciled');

-- Add source column to transactions table
ALTER TABLE transactions
ADD COLUMN source transaction_source NOT NULL DEFAULT 'manual';

-- Update existing records: if transaction_hash exists for this item, mark as bank-reconciled
UPDATE transactions t
SET source = 'bank-reconciled'
WHERE EXISTS (
  SELECT 1
  FROM transaction_hashes th
  WHERE th.item_id = t.item_id
);

-- Add index for querying by source
CREATE INDEX idx_transactions_source ON transactions(source);

-- Comment for documentation
COMMENT ON COLUMN transactions.source IS 'Source of transaction: manual (user-entered) or bank-reconciled (matched from bank statement)';
