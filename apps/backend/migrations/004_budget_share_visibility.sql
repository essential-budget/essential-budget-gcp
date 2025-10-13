-- Migration: Add share visibility control to budgets
-- This allows budget owners to control whether all shared users can see
-- the full list of people the budget is shared with, or just the count.

-- Add share_details_visible_to_all column to budgets table
ALTER TABLE budgets
ADD COLUMN share_details_visible_to_all BOOLEAN NOT NULL DEFAULT FALSE;

-- Add comment explaining the column
COMMENT ON COLUMN budgets.share_details_visible_to_all IS
'Controls whether all shared users (editors/viewers) can see the full list of people the budget is shared with.
If FALSE (default), only owners see the full list. Editors/viewers only see who shared with them and when.
If TRUE, all shared users can see the complete sharing list.';
