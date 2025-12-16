-- Migration: Add is_shared column to budgets table
-- This column controls whether the budget access UI is shown in the edit dialog.
-- When false (default for NEW budgets), the budget is "private" and sharing is disabled.
-- When true, the user list and sharing options are visible.

-- Add the is_shared column to budgets table
ALTER TABLE budgets ADD COLUMN IF NOT EXISTS is_shared BOOLEAN NOT NULL DEFAULT FALSE;

-- Set is_shared = TRUE for budgets that have more than one user in budget_access
-- (i.e., shared with at least one other person besides the owner)
UPDATE budgets b
SET is_shared = TRUE
WHERE (
  SELECT COUNT(*)
  FROM budget_access ba
  WHERE ba.budget_id = b.id
) > 1;

-- Add comment explaining the column
COMMENT ON COLUMN budgets.is_shared IS 'Controls whether budget access/sharing UI is enabled. When false, budget is private with no sharing options shown.';
