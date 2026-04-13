-- Migration 041: Create Plaid integration tables
-- Creates tables for Plaid bank connectivity: plaid_items, plaid_accounts, plaid_synced_transactions

-- ============================================================================
-- Table: plaid_items
-- Stores Plaid Item connections (one per user-institution pair)
-- access_token is encrypted with AES-256-GCM at the application layer
-- ============================================================================

CREATE TABLE IF NOT EXISTS plaid_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_token TEXT NOT NULL,           -- ENCRYPTED (AES-256-GCM)
  item_id VARCHAR(255) NOT NULL,        -- Plaid Item ID
  institution_id VARCHAR(255),          -- Plaid Institution ID
  institution_name VARCHAR(255),        -- Display name (e.g., "Chase")
  status VARCHAR(50) DEFAULT 'active',  -- 'active' | 'requires_update' | 'disabled'
  transactions_cursor TEXT,             -- Cursor for /transactions/sync
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT unique_user_item UNIQUE (user_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_plaid_items_user_id ON plaid_items(user_id);
CREATE INDEX IF NOT EXISTS idx_plaid_items_status ON plaid_items(status);

ALTER TABLE plaid_items OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_items TO db_app;

-- ============================================================================
-- Table: plaid_accounts
-- Stores Plaid Account metadata, linked to plaid_items
-- Can be linked to budget accounts for transaction syncing
-- ============================================================================

CREATE TABLE IF NOT EXISTS plaid_accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  plaid_item_id UUID NOT NULL REFERENCES plaid_items(id) ON DELETE CASCADE,
  account_id VARCHAR(255) NOT NULL,     -- Plaid Account ID
  name VARCHAR(255) NOT NULL,           -- Account name from Plaid
  official_name VARCHAR(255),           -- Official name from institution
  type VARCHAR(50) NOT NULL,            -- 'depository', 'credit', etc.
  subtype VARCHAR(50),                  -- 'checking', 'savings', etc.
  mask VARCHAR(10),                     -- Last 4 digits (e.g., "1234")
  budget_account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
  last_fetched_balance INTEGER,         -- Bank balance in minor units
  last_fetched_at TIMESTAMPTZ,          -- When balance was last fetched
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT unique_plaid_account UNIQUE (plaid_item_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_plaid_accounts_item ON plaid_accounts(plaid_item_id);
CREATE INDEX IF NOT EXISTS idx_plaid_accounts_budget_account ON plaid_accounts(budget_account_id);

ALTER TABLE plaid_accounts OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_accounts TO db_app;

-- ============================================================================
-- Table: plaid_synced_transactions
-- Stores raw transactions from Plaid for matching/import
-- ============================================================================

CREATE TABLE IF NOT EXISTS plaid_synced_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  plaid_account_id UUID NOT NULL REFERENCES plaid_accounts(id) ON DELETE CASCADE,
  plaid_transaction_id VARCHAR(255) NOT NULL,  -- Plaid's stable transaction_id
  date DATE NOT NULL,
  description TEXT NOT NULL,
  amount INTEGER NOT NULL,              -- Minor units (negative = expense)
  hash TEXT NOT NULL,                   -- Content hash for cross-source matching
  synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  CONSTRAINT unique_plaid_transaction UNIQUE (plaid_account_id, plaid_transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_plaid_synced_tx_account ON plaid_synced_transactions(plaid_account_id);
CREATE INDEX IF NOT EXISTS idx_plaid_synced_tx_date ON plaid_synced_transactions(date);

ALTER TABLE plaid_synced_transactions OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_synced_transactions TO db_app;
