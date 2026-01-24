-- Migration: Create missing change records for transactions
-- Problem: Bulk transaction resolution wasn't creating change records for tracking items
-- that didn't already have one. This caused transactions to not show in the UI because
-- the frontend joins transactions via item_event_changes (schedule_id + position).
--
-- This migration creates minimal change records for all transactions that exist in the
-- transactions table but don't have a corresponding item_event_changes record.

-- Insert change records for transactions missing them
-- Uses ON CONFLICT to handle any race conditions
INSERT INTO item_event_changes (
  budget_id,
  item_id,
  schedule_id,
  position,
  in_history
)
SELECT DISTINCT
  t.budget_id,
  t.item_id,
  t.schedule_id,
  t.position,
  t.in_history
FROM transactions t
WHERE NOT EXISTS (
  SELECT 1 FROM item_event_changes c
  WHERE c.schedule_id = t.schedule_id
    AND c.position = t.position
    AND c.in_history = t.in_history
    AND c.budget_id = t.budget_id
)
ON CONFLICT (schedule_id, position, in_history, budget_id) DO NOTHING;

-- Note: item_event_changes table already exists with proper ownership (db_owner)
-- and permissions (db_app has SELECT, INSERT, UPDATE, DELETE)
