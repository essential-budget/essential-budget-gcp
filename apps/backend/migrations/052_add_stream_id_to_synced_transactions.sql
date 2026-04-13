-- Migration 052: Add stream_id to plaid_synced_transactions
--
-- Links individual transactions to their parent recurring stream (if any).
-- Used to filter out transactions already represented by recurring streams
-- during budget creation, and for debugging production sync issues.
--
-- No FK constraint because plaid_synced_transactions is partitioned and PG
-- does not support FK references from partitioned tables.

ALTER TABLE plaid_synced_transactions ADD COLUMN IF NOT EXISTS stream_id TEXT;

-- Partial index for fast lookups: find transactions belonging to a stream
CREATE INDEX IF NOT EXISTS idx_plaid_synced_tx_stream_id
  ON plaid_synced_transactions(stream_id)
  WHERE stream_id IS NOT NULL;
