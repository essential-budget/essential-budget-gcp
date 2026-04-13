-- Migration 048: Add plaid_account_id to accounts table
-- Links budget accounts directly to Plaid accounts for transaction matching.
-- This is the forward link (accounts → plaid_accounts).
-- The reverse link (plaid_accounts.budget_account_id → accounts) already exists.

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS plaid_account_id UUID REFERENCES plaid_accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_accounts_plaid_account_id ON accounts(plaid_account_id);
