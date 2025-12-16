-- Migration: Track who made a budget public and when
-- Adds made_public_by_user_id and made_public_at columns to budgets table
-- This enables attribution when displaying public budgets

-- Add columns to track public budget authorship
ALTER TABLE budgets ADD COLUMN IF NOT EXISTS made_public_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE budgets ADD COLUMN IF NOT EXISTS made_public_at TIMESTAMPTZ;

COMMENT ON COLUMN budgets.made_public_by_user_id IS
  'User who made this budget public. NULL if budget is private or if the user was deleted.';

COMMENT ON COLUMN budgets.made_public_at IS
  'Timestamp when the budget was made public. NULL if budget is private.';

-- Create index for efficient lookup of public budgets by author
CREATE INDEX IF NOT EXISTS idx_budgets_made_public_by
  ON budgets(made_public_by_user_id)
  WHERE is_public = true AND made_public_by_user_id IS NOT NULL;
