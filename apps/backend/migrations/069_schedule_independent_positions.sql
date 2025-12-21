-- ============================================================================
-- Migration 069: Schedule-Independent Positions
-- ============================================================================
-- This migration changes position tracking from item-level to schedule-level.
-- Each schedule now has its own independent position namespace.
--
-- BREAKING CHANGE: Requires data migration script after schema changes.
-- See: apps/backend/scripts/migrate-schedule-positions.ts
-- ============================================================================

-- ============================================================================
-- PHASE 1: Create new schedule-level position tables
-- ============================================================================

-- Schedule-level resolved positions (replaces item_resolved_positions)
CREATE TABLE IF NOT EXISTS schedule_resolved_positions (
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  resolved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (schedule_id, position)
);

ALTER TABLE schedule_resolved_positions OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON schedule_resolved_positions TO db_app;

CREATE INDEX IF NOT EXISTS idx_schedule_resolved_positions_schedule
  ON schedule_resolved_positions(schedule_id);

-- Schedule-level deleted positions (replaces item_deleted_positions)
CREATE TABLE IF NOT EXISTS schedule_deleted_positions (
  schedule_id UUID NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (schedule_id, position)
);

ALTER TABLE schedule_deleted_positions OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON schedule_deleted_positions TO db_app;

CREATE INDEX IF NOT EXISTS idx_schedule_deleted_positions_schedule
  ON schedule_deleted_positions(schedule_id);

-- ============================================================================
-- PHASE 2: Add schedule_id columns to existing tables
-- ============================================================================

-- Add schedule_id to item_event_changes (PARTITIONED - no FK constraint)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'item_event_changes' AND column_name = 'schedule_id'
  ) THEN
    ALTER TABLE item_event_changes ADD COLUMN schedule_id UUID;
    CREATE INDEX idx_changes_schedule ON item_event_changes(schedule_id);
  END IF;
END $$;

-- Update unique constraint: change from (item_id, position) to (schedule_id, position)
-- First drop the old constraint, then add the new one
DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  -- Find the old unique constraint on (item_id, position, in_history, budget_id)
  SELECT c.conname INTO constraint_name
  FROM pg_constraint c
  JOIN pg_class t ON c.conrelid = t.oid
  WHERE t.relname = 'item_event_changes'
    AND c.contype = 'u'
    AND array_length(c.conkey, 1) = 4;

  -- Drop the old constraint if it exists
  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE item_event_changes DROP CONSTRAINT %I', constraint_name);
  END IF;

  -- Add new unique constraint on (schedule_id, position, in_history, budget_id)
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_class t ON c.conrelid = t.oid
    WHERE t.relname = 'item_event_changes'
      AND c.conname = 'item_event_changes_schedule_position_unique'
  ) THEN
    ALTER TABLE item_event_changes
      ADD CONSTRAINT item_event_changes_schedule_position_unique
      UNIQUE (schedule_id, position, in_history, budget_id);
  END IF;
END $$;

-- Add schedule_id to transactions (PARTITIONED - no FK constraint)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'transactions' AND column_name = 'schedule_id'
  ) THEN
    ALTER TABLE transactions ADD COLUMN schedule_id UUID;
    CREATE INDEX idx_transactions_schedule ON transactions(schedule_id);
  END IF;
END $$;

-- Add schedule_id to history (PARTITIONED - no FK constraint)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'history' AND column_name = 'schedule_id'
  ) THEN
    ALTER TABLE history ADD COLUMN schedule_id UUID;
    CREATE INDEX idx_history_schedule ON history(schedule_id);
  END IF;
END $$;

-- Rename item_hash to schedule_hash in history
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'history' AND column_name = 'item_hash'
  ) THEN
    ALTER TABLE history RENAME COLUMN item_hash TO schedule_hash;
  END IF;
END $$;

-- Add schedule_id to transaction_hashes (NOT partitioned - can have FK)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'transaction_hashes' AND column_name = 'schedule_id'
  ) THEN
    ALTER TABLE transaction_hashes ADD COLUMN schedule_id UUID REFERENCES schedules(id) ON DELETE CASCADE;
  END IF;
END $$;

-- ============================================================================
-- PHASE 3: Create cascade delete trigger for schedules
-- ============================================================================
-- Since partitioned tables can't have FK constraints, we need a trigger
-- to clean up orphaned records when a schedule is deleted.

CREATE OR REPLACE FUNCTION fn_trigger_cascade_schedule_delete()
RETURNS TRIGGER AS $$
BEGIN
  -- Set schedule_id to NULL on partitioned tables (orphan cleanup)
  -- These records become historical/orphaned but are kept for audit
  UPDATE transactions SET schedule_id = NULL WHERE schedule_id = OLD.id;
  UPDATE history SET schedule_id = NULL WHERE schedule_id = OLD.id;
  UPDATE item_event_changes SET schedule_id = NULL WHERE schedule_id = OLD.id;

  -- Non-partitioned tables with FK will cascade automatically via ON DELETE CASCADE

  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_trigger_cascade_schedule_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_trigger_cascade_schedule_delete() TO db_app;

-- Create trigger if not exists
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trigger_cascade_schedule_delete'
  ) THEN
    CREATE TRIGGER trigger_cascade_schedule_delete
      BEFORE DELETE ON schedules
      FOR EACH ROW
      EXECUTE FUNCTION fn_trigger_cascade_schedule_delete();
  END IF;
END $$;

-- ============================================================================
-- PHASE 4: Update v_items view to include schedule-level positions
-- ============================================================================
-- NOTE: Must preserve existing column aliases (bgt, nm, sch, etc.) for repository compatibility
-- DROP is required because we're removing item-level res/del columns (now in schedule objects)

DROP VIEW IF EXISTS v_items;
CREATE VIEW v_items AS
SELECT
  i.id,
  i.budget_id AS bgt,
  i.name AS nm,
  i.description AS des,
  i.account_id AS act,
  i.category_id AS cat,
  i.auto_pay AS auto,
  i.sort_order AS sort,
  i.bank_description AS bnk,
  i.track_actuals AS trk,
  -- Schedules with their resolved/deleted positions (schedule-level, NEW)
  (SELECT COALESCE(json_agg(
    json_build_object(
      'id', s.id,
      'amt', s.amount,
      'rep', s.is_repeating,
      'weekly', s.is_weekly,
      'evy', s.interval_every,
      'on', s.one_time_date,
      'beg', s.start_date,
      'end', s.end_date,
      'hasEnd', s.has_end,
      'dts', (SELECT COALESCE(array_agg(day_of_month ORDER BY day_of_month), ARRAY[]::int[]) FROM schedule_monthly_dates WHERE schedule_id = s.id),
      'dys', (SELECT COALESCE(array_agg(day_of_week ORDER BY day_of_week), ARRAY[]::int[]) FROM schedule_weekdays WHERE schedule_id = s.id),
      -- Schedule-level positions (NEW - moved from item-level)
      'res', (SELECT COALESCE(array_agg(position ORDER BY position), ARRAY[]::int[]) FROM schedule_resolved_positions WHERE schedule_id = s.id),
      'del', (SELECT COALESCE(array_agg(position ORDER BY position), ARRAY[]::int[]) FROM schedule_deleted_positions WHERE schedule_id = s.id)
    )
  ), '[]'::json) FROM schedules s WHERE s.item_id = i.id) AS sch,
  -- Transaction hashes (unchanged)
  (SELECT COALESCE(json_agg(
    json_build_object(
      'h', th.hash,
      'd', th.processed_date
    ) ORDER BY th.processed_date DESC
  ), '[]'::json) FROM transaction_hashes th WHERE th.item_id = i.id) AS "txHsh"
FROM items i;

-- Set ownership and grant access
ALTER VIEW v_items OWNER TO db_owner;
GRANT SELECT ON v_items TO db_app;

-- ============================================================================
-- PHASE 5: Update fn_search_history for schedule_id and schedule_hash
-- ============================================================================

DROP FUNCTION IF EXISTS fn_search_history(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION fn_search_history(
  p_user_id UUID,
  p_budget_id UUID,
  p_search_text TEXT,
  p_timezone TEXT DEFAULT 'UTC',
  p_status TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  status CHAR(1),
  created_at TIMESTAMPTZ,
  due_date DATE,
  name TEXT,
  description TEXT,
  amount INTEGER,
  budgeted_amount INTEGER,
  paid_date DATE,
  budget_id UUID,
  item_id UUID,
  schedule_id UUID,
  "position" INTEGER,
  account_id UUID,
  account_name TEXT,
  category_id UUID,
  category_type CHAR(1),
  category_name TEXT,
  icon_name TEXT,
  palette_index SMALLINT,
  is_income BOOLEAN,
  is_subcategory BOOLEAN,
  schedule_hash TEXT,
  account_hash TEXT,
  category_hash TEXT,
  transaction_hash TEXT,
  change_id UUID,
  chg_id UUID,
  chg_budget_id UUID,
  chg_item_id UUID,
  chg_position INTEGER,
  chg_name TEXT,
  chg_description TEXT,
  chg_amount INTEGER,
  chg_pay_on_date DATE,
  chg_paid_date DATE,
  chg_sort_order NUMERIC(15, 8)
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  normalized_query TEXT;
BEGIN
  normalized_query := regexp_replace(p_search_text, '^\$', '', 'g');
  normalized_query := regexp_replace(normalized_query, '^0+', '', 'g');

  RETURN QUERY
  SELECT
    h.id,
    h.status,
    h.created_at,
    h.due_date,
    h.name,
    h.description,
    h.amount,
    h.budgeted_amount,
    h.paid_date,
    h.budget_id,
    h.item_id,
    h.schedule_id,
    h.position,
    h.account_id,
    h.account_name,
    h.category_id,
    h.category_type,
    h.category_name,
    h.icon_name,
    h.palette_index,
    (h.category_type = 'I') AS is_income,
    (h.category_parent_id IS NOT NULL) AS is_subcategory,
    h.schedule_hash,
    h.account_hash,
    h.category_hash,
    h.transaction_hash,
    h.change_id,
    c.id AS chg_id,
    c.budget_id AS chg_budget_id,
    c.item_id AS chg_item_id,
    c.position AS chg_position,
    c.name AS chg_name,
    c.description AS chg_description,
    c.amount AS chg_amount,
    c.pay_on_date AS chg_pay_on_date,
    c.paid_date AS chg_paid_date,
    c.sort_order AS chg_sort_order
  FROM history h
  LEFT JOIN item_event_changes c ON h.change_id = c.id
  WHERE h.budget_id = p_budget_id
    AND (p_status IS NULL OR h.status = p_status)
    AND (
      h.search_text_vector @@ websearch_to_tsquery('english', normalized_query)
      OR
      h.search_text ILIKE '%' || p_search_text || '%'
    )
  ORDER BY
    ts_rank(h.search_text_vector, websearch_to_tsquery('english', normalized_query)) DESC,
    h.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;

ALTER FUNCTION fn_search_history(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_history(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- ============================================================================
-- NOTES:
-- ============================================================================
-- After running this migration, you MUST run the data migration script:
--   DATABASE_URL=... bun run apps/backend/scripts/migrate-schedule-positions.ts
--
-- The old tables (item_resolved_positions, item_deleted_positions) should be
-- dropped AFTER the data migration and code deployment are verified working.
-- ============================================================================
