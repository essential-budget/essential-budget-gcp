-- Migration 042: Create Plaid recurring streams table
-- Stores detected recurring transactions (subscriptions/bills) from Plaid
-- Data is cached from Plaid API and refreshed periodically

-- ============================================================================
-- Table: plaid_recurring_streams
-- Stores recurring transaction streams detected by Plaid
-- ============================================================================

CREATE TABLE IF NOT EXISTS plaid_recurring_streams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plaid_account_id UUID NOT NULL REFERENCES plaid_accounts(id) ON DELETE CASCADE,
  stream_id TEXT NOT NULL,                -- Plaid's stream_id (unique per account)
  stream_type TEXT NOT NULL CHECK (stream_type IN ('inflow', 'outflow')),
  merchant_name TEXT,                     -- Can be null
  description TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN (
    'UNKNOWN', 'WEEKLY', 'BIWEEKLY', 'SEMI_MONTHLY', 'MONTHLY', 'ANNUALLY'
  )),
  average_amount INTEGER NOT NULL,        -- Plaid amount * 100 (cents)
  last_amount INTEGER NOT NULL,           -- Plaid amount * 100 (cents)
  first_date DATE NOT NULL,
  last_date DATE NOT NULL,
  predicted_next_date DATE,               -- Can be null if not predictable
  is_active BOOLEAN NOT NULL DEFAULT true,
  status TEXT NOT NULL CHECK (status IN (
    'UNKNOWN', 'MATURE', 'EARLY_DETECTION', 'TOMBSTONED'
  )),
  category_primary TEXT,                  -- personal_finance_category.primary
  category_detailed TEXT,                 -- personal_finance_category.detailed
  iso_currency_code TEXT NOT NULL DEFAULT 'USD',
  last_fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plaid_account_id, stream_id)
);

CREATE INDEX IF NOT EXISTS idx_plaid_recurring_streams_account ON plaid_recurring_streams(plaid_account_id);
CREATE INDEX IF NOT EXISTS idx_plaid_recurring_streams_active ON plaid_recurring_streams(is_active, status)
  WHERE is_active = true AND status IN ('MATURE', 'EARLY_DETECTION');

ALTER TABLE plaid_recurring_streams OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_recurring_streams TO db_app;
