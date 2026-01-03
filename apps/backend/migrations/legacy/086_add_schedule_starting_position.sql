-- Migration: Add starting_position column to schedules table
-- Purpose: Simplify the complex res/del position tracking with a single integer offset
--
-- The starting_position replaces the need for schedule_resolved_positions and
-- schedule_deleted_positions tables for position offsetting when schedules change.
--
-- When a schedule changes dates, instead of preserving stale res/del arrays,
-- the user now specifies a starting position number. The displayed position
-- becomes: starting_position + calculated_position - 1
--
-- For example, if starting_position = 5 and this is the 1st occurrence:
--   displayed position = 5 + 1 - 1 = 5 (Payment #5)

-- Add starting_position column with default of 1 (preserves existing behavior)
ALTER TABLE schedules
ADD COLUMN IF NOT EXISTS starting_position INTEGER NOT NULL DEFAULT 1;

-- Add comment explaining the column
COMMENT ON COLUMN schedules.starting_position IS
  'The display number for the first event. Events display as starting_position + calculated_position - 1';

-- No additional grants needed - existing table grants cover the new column
-- No index needed - column is not used for filtering/sorting in queries
