-- Migration: Add pay_on_date column to history table
--
-- Purpose: Store the effective/displayed date separately from the original scheduled date.
-- - due_date: Original scheduled date (when the event was supposed to occur per the schedule)
-- - pay_on_date: Effective date (user-adjusted date via change record, or same as due_date if not moved)
--
-- Charts should use pay_on_date to display resolved items on the same date where they appeared on the planner.
--
-- See: docs/issues/history-date-mismatch.md

-- Step 1: Add pay_on_date column to the partitioned history table
-- Adding to parent automatically adds to all partitions
ALTER TABLE history ADD COLUMN IF NOT EXISTS pay_on_date DATE;

-- Step 2: Add comment explaining the column
COMMENT ON COLUMN history.pay_on_date IS 'Effective/displayed date for the event. If user moved the event via a change record, this is the adjusted date. Otherwise same as due_date. Charts use this for date range filtering.';

-- Step 3: Populate pay_on_date from linked change record or fall back to due_date
-- This handles existing data:
-- - If change_id exists and change has pay_on_date -> use it
-- - Otherwise -> use due_date (original scheduled date)
UPDATE history h
SET pay_on_date = COALESCE(
  (SELECT c.pay_on_date FROM item_event_changes c WHERE c.id = h.change_id),
  h.due_date
)
WHERE h.pay_on_date IS NULL;

-- Step 4: Make pay_on_date NOT NULL with default for future inserts
-- New records should always have pay_on_date set by application code,
-- but default to due_date as a safety net
ALTER TABLE history ALTER COLUMN pay_on_date SET DEFAULT NULL;

-- Note: We intentionally do NOT make pay_on_date NOT NULL because:
-- 1. The application code needs to be updated first to populate it
-- 2. We want flexibility during the transition period
-- After verifying the application is correctly setting pay_on_date,
-- a follow-up migration can add the NOT NULL constraint if desired.

-- Step 5: Create index for efficient date range queries on pay_on_date
-- Charts filter by pay_on_date to show resolved items in the correct period
CREATE INDEX IF NOT EXISTS idx_history_pay_on_date ON history (pay_on_date);

-- Note: No permission changes needed - db_app already has full CRUD on history table
