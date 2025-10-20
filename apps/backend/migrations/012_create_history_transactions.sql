-- Migration 012: Create history_transactions table
-- Stores transaction data when events are resolved/deleted
-- Allows restoring transactions when history is undone
-- Prevents permanent loss of transaction data when items are deleted

CREATE TABLE history_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  history_id UUID NOT NULL REFERENCES history(id) ON DELETE CASCADE,
  item_id UUID NOT NULL,  -- Denormalized for queries, no FK (item may be deleted)
  position INTEGER NOT NULL,
  amount INTEGER NOT NULL, -- Amount in minor units (cents), negative for expenses
  date DATE NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for performance
CREATE INDEX idx_history_transactions_history_id ON history_transactions(history_id);
CREATE INDEX idx_history_transactions_item_pos ON history_transactions(item_id, position);
CREATE INDEX idx_history_transactions_date ON history_transactions(date);

-- RLS policy for security
ALTER TABLE history_transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users view accessible history_transactions" ON history_transactions
  FOR SELECT
  USING (
    history_id IN (
      SELECT h.id FROM history h
      JOIN budgets b ON b.id = h.budget_id
      WHERE b.user_id = (SELECT id FROM users WHERE firebase_uid = current_setting('app.current_user_uid', true))
    )
  );

CREATE POLICY "Users insert accessible history_transactions" ON history_transactions
  FOR INSERT
  WITH CHECK (
    history_id IN (
      SELECT h.id FROM history h
      JOIN budgets b ON b.id = h.budget_id
      WHERE b.user_id = (SELECT id FROM users WHERE firebase_uid = current_setting('app.current_user_uid', true))
    )
  );

CREATE POLICY "Users delete accessible history_transactions" ON history_transactions
  FOR DELETE
  USING (
    history_id IN (
      SELECT h.id FROM history h
      JOIN budgets b ON b.id = h.budget_id
      WHERE b.user_id = (SELECT id FROM users WHERE firebase_uid = current_setting('app.current_user_uid', true))
    )
  );

-- Comment for documentation
COMMENT ON TABLE history_transactions IS 'Archives transaction data when events are resolved/deleted. Restored on undo, deleted with history record.';
COMMENT ON COLUMN history_transactions.history_id IS 'Links to history record, CASCADE deletes when history is deleted';
COMMENT ON COLUMN history_transactions.item_id IS 'Denormalized item_id (no FK) - item may be deleted but we keep transaction history';
COMMENT ON COLUMN history_transactions.position IS 'Position of the event this transaction belonged to';
