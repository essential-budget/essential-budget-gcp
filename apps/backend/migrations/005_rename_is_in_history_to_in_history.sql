-- Migration 005: Rename is_in_history to in_history
-- Fixes unnecessary naming that broke backward compatibility

-- Rename the column
ALTER TABLE item_event_changes
  RENAME COLUMN is_in_history TO in_history;

-- Drop old index
DROP INDEX IF EXISTS idx_event_changes_active;

-- Recreate index with correct column name
CREATE INDEX idx_event_changes_active ON item_event_changes(item_id, in_history) WHERE in_history = false;
