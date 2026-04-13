-- Migration: Add plaid_stream_id to items table
--
-- Links budget items to Plaid recurring streams for deterministic sync.
-- When a budget is created from Plaid data, each item stores the stream_id
-- of the Plaid recurring stream it was created from. This enables reliable
-- sync without fuzzy string matching.

ALTER TABLE items ADD COLUMN IF NOT EXISTS plaid_stream_id TEXT;

-- Index for quick lookup during sync (find items by stream_id)
CREATE INDEX IF NOT EXISTS idx_items_plaid_stream_id
  ON items (plaid_stream_id)
  WHERE plaid_stream_id IS NOT NULL;

COMMENT ON COLUMN items.plaid_stream_id IS 'Plaid recurring stream ID. Set when item is created from Plaid data. Used for deterministic budget sync.';
