-- Migration 004: Fix transactions table schema
-- Replace item_event_change_id with item_id + position for direct item relationship

-- Drop the old transactions table
-- Safe to drop since this is a new feature and no production data exists
DROP TABLE IF EXISTS transactions CASCADE;

-- Recreate with correct schema
CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  item_id UUID NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL, -- Event position within the item's schedule
  amount INTEGER NOT NULL, -- Amount in minor units (cents), negative for expenses
  date DATE NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Prevent duplicate transactions for the same item event
  CONSTRAINT unique_transaction UNIQUE(item_id, position, date, amount, description)
);

-- Indexes for performance
CREATE INDEX idx_transactions_item_pos ON transactions(item_id, position);
CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_item_id ON transactions(item_id);

-- RLS policy for security
ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users view accessible transactions" ON transactions
  FOR SELECT
  USING (
    item_id IN (
      SELECT i.id FROM items i
      JOIN budgets b ON b.id = i.budget_id
      WHERE b.user_id = (SELECT id FROM users WHERE firebase_uid = current_setting('app.current_user_uid', true))
    )
  );

CREATE POLICY "Users insert accessible transactions" ON transactions
  FOR INSERT
  WITH CHECK (
    item_id IN (
      SELECT i.id FROM items i
      JOIN budgets b ON b.id = i.budget_id
      WHERE b.user_id = (SELECT id FROM users WHERE firebase_uid = current_setting('app.current_user_uid', true))
    )
  );

CREATE POLICY "Users update accessible transactions" ON transactions
  FOR UPDATE
  USING (
    item_id IN (
      SELECT i.id FROM items i
      JOIN budgets b ON b.id = i.budget_id
      WHERE b.user_id = (SELECT id FROM users WHERE firebase_uid = current_setting('app.current_user_uid', true))
    )
  );

CREATE POLICY "Users delete accessible transactions" ON transactions
  FOR DELETE
  USING (
    item_id IN (
      SELECT i.id FROM items i
      JOIN budgets b ON b.id = i.budget_id
      WHERE b.user_id = (SELECT id FROM users WHERE firebase_uid = current_setting('app.current_user_uid', true))
    )
  );

-- Comment for documentation
COMMENT ON TABLE transactions IS 'Stores actual transactions matched to budget item events for tracking spending';
COMMENT ON COLUMN transactions.position IS 'Position of the item event this transaction resolves (calculated from schedules)';
COMMENT ON COLUMN transactions.amount IS 'Transaction amount in minor units (cents), negative for expenses';
