-- Migration: Create user_budget_sort table for per-user budget ordering
-- This allows each user to maintain their own independent sort order for:
-- - Budgets they own
-- - Budgets shared with them
-- - Public budgets they've subscribed to

-- Create user_budget_sort table
CREATE TABLE IF NOT EXISTS user_budget_sort (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  sort_order NUMERIC(15, 8) NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

  -- Each user can have each budget in their list only once
  CONSTRAINT user_budget_sort_unique UNIQUE (user_id, budget_id)
);

-- Index for efficient querying by user
CREATE INDEX IF NOT EXISTS idx_user_budget_sort_user_id_sort
  ON user_budget_sort(user_id, sort_order);

-- Index for efficient lookup by budget (for cleanup when budget deleted)
CREATE INDEX IF NOT EXISTS idx_user_budget_sort_budget_id
  ON user_budget_sort(budget_id);

-- Trigger to update updated_at timestamp
CREATE TRIGGER trigger_user_budget_sort_updated_at
  BEFORE UPDATE ON user_budget_sort
  FOR EACH ROW
  EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Migrate existing data from budgets.sort_order
-- Step 1: For each user, create records for all budgets they own
INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
SELECT
  b.user_id,
  b.id AS budget_id,
  COALESCE(b.sort_order, 100) AS sort_order
FROM budgets b
ON CONFLICT (user_id, budget_id) DO NOTHING;

-- Step 2: For each user, add budgets shared with them (append to end)
INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
SELECT
  bs.shared_with_user_id AS user_id,
  bs.budget_id,
  -- Calculate position: max existing sort + row number
  COALESCE(
    (SELECT MAX(ubs.sort_order) FROM user_budget_sort ubs WHERE ubs.user_id = bs.shared_with_user_id),
    0
  ) + ROW_NUMBER() OVER (PARTITION BY bs.shared_with_user_id ORDER BY bs.created_at)
FROM budget_shares bs
WHERE bs.accepted_at IS NOT NULL  -- Only accepted shares
  AND bs.shared_with_user_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM budgets b WHERE b.id = bs.budget_id)
ON CONFLICT (user_id, budget_id) DO NOTHING;

-- Step 3: For each user, add public budgets they've subscribed to (append to end)
-- Only run if the public_budget_users table exists
DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'public_budget_users') THEN
    INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
    SELECT
      pbu.user_id,
      pbu.budget_id,
      -- Calculate position: max existing sort + row number
      COALESCE(
        (SELECT MAX(ubs.sort_order) FROM user_budget_sort ubs WHERE ubs.user_id = pbu.user_id),
        0
      ) + ROW_NUMBER() OVER (PARTITION BY pbu.user_id ORDER BY pbu.created_at)
    FROM public_budget_users pbu
    WHERE EXISTS (SELECT 1 FROM budgets b WHERE b.id = pbu.budget_id AND b.is_public = true)
    ON CONFLICT (user_id, budget_id) DO NOTHING;
  END IF;
END $$;

-- Create function to automatically add sort record when a budget is shared
CREATE OR REPLACE FUNCTION fn_create_user_budget_sort_on_share()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  max_sort NUMERIC(15, 8);
BEGIN
  -- Only proceed if share was accepted and recipient user ID is set
  IF NEW.accepted_at IS NOT NULL AND NEW.shared_with_user_id IS NOT NULL THEN
    -- Get max sort_order for the recipient user (default to 0 if none exist)
    SELECT COALESCE(MAX(sort_order), 0) INTO max_sort
    FROM user_budget_sort
    WHERE user_id = NEW.shared_with_user_id;

    -- Create sort record for recipient (append to end of their list)
    INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
    VALUES (NEW.shared_with_user_id, NEW.budget_id, max_sort + 1)
    ON CONFLICT (user_id, budget_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

-- Trigger on budget_shares to auto-create sort records
CREATE TRIGGER trigger_create_user_budget_sort_on_share
  AFTER INSERT OR UPDATE ON budget_shares
  FOR EACH ROW
  EXECUTE FUNCTION fn_create_user_budget_sort_on_share();

-- Create function to automatically add sort record when subscribing to public budget
CREATE OR REPLACE FUNCTION fn_create_user_budget_sort_on_public_subscribe()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  max_sort NUMERIC(15, 8);
BEGIN
  -- Get max sort_order for this user (default to 0 if none exist)
  SELECT COALESCE(MAX(sort_order), 0) INTO max_sort
  FROM user_budget_sort
  WHERE user_id = NEW.user_id;

  -- Create sort record (append to end of user's list)
  INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
  VALUES (NEW.user_id, NEW.budget_id, max_sort + 1)
  ON CONFLICT (user_id, budget_id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- Trigger on public_budget_users to auto-create sort records
-- Only create trigger if table exists
DO $$
BEGIN
  IF EXISTS (SELECT FROM information_schema.tables WHERE table_name = 'public_budget_users') THEN
    EXECUTE 'CREATE TRIGGER trigger_create_user_budget_sort_on_public_subscribe
      AFTER INSERT ON public_budget_users
      FOR EACH ROW
      EXECUTE FUNCTION fn_create_user_budget_sort_on_public_subscribe()';
  END IF;
END $$;

-- Create function to automatically add sort record when a new budget is created
CREATE OR REPLACE FUNCTION fn_create_user_budget_sort_on_budget_create()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  max_sort NUMERIC(15, 8);
BEGIN
  -- Get max sort_order for this user (default to 0 if none exist)
  SELECT COALESCE(MAX(sort_order), 0) INTO max_sort
  FROM user_budget_sort
  WHERE user_id = NEW.user_id;

  -- Create sort record for the budget owner
  INSERT INTO user_budget_sort (user_id, budget_id, sort_order)
  VALUES (NEW.user_id, NEW.id, max_sort + 1)
  ON CONFLICT (user_id, budget_id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- Trigger on budgets to auto-create sort records for new budgets
CREATE TRIGGER trigger_create_user_budget_sort_on_budget_create
  AFTER INSERT ON budgets
  FOR EACH ROW
  EXECUTE FUNCTION fn_create_user_budget_sort_on_budget_create();
