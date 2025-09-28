-- Add unique constraint for budget shares to prevent duplicate shares
ALTER TABLE budget_shares
ADD CONSTRAINT unique_budget_share
UNIQUE (budget_id, shared_with_email);