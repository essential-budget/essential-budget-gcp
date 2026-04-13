-- Migration: Preserve history records when items are deleted
--
-- Problem: history.item_id has ON DELETE CASCADE, so deleting an item
-- permanently destroys all its history records (resolved/deleted events).
-- This causes users to lose financial history when they delete budget items.
--
-- Fix: Change the FK to ON DELETE SET NULL so history records survive
-- with item_id = NULL. The history table already stores denormalized data
-- (name, amount, account_name, category_name, etc.) so records remain
-- meaningful without the item reference.
--
-- Also fixes item_event_changes (planner change records) the same way,
-- since those are referenced by history.change_id for undo operations.

-- Helper: drop non-inherited FK constraints on a specific column
-- Skips inherited constraints (partitions inherit FKs from parent)
CREATE OR REPLACE FUNCTION pg_temp.drop_fks_on_column(p_table TEXT, p_column TEXT)
RETURNS VOID AS $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attnum = ANY(con.conkey) AND att.attrelid = con.conrelid
    WHERE con.conrelid = p_table::regclass
      AND con.contype = 'f'
      AND att.attname = p_column
      AND NOT con.conislocal = false  -- skip purely inherited constraints
  LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', p_table, r.conname);
  END LOOP;
END;
$$ LANGUAGE plpgsql;

-- 1. Make history.item_id nullable and replace FK with SET NULL
ALTER TABLE history ALTER COLUMN item_id DROP NOT NULL;
SELECT pg_temp.drop_fks_on_column('history', 'item_id');
ALTER TABLE history
  ADD CONSTRAINT history_item_id_fkey
  FOREIGN KEY (item_id) REFERENCES public.items(id) ON DELETE SET NULL;

-- 2. Make item_event_changes.item_id nullable and replace FK with SET NULL
-- changes_active inherits from item_event_changes, so FK change propagates
ALTER TABLE item_event_changes ALTER COLUMN item_id DROP NOT NULL;
SELECT pg_temp.drop_fks_on_column('item_event_changes', 'item_id');
ALTER TABLE item_event_changes
  ADD CONSTRAINT item_event_changes_item_id_fkey
  FOREIGN KEY (item_id) REFERENCES public.items(id) ON DELETE SET NULL;

-- 3. Make changes_active.item_id nullable (FK is inherited from parent)
ALTER TABLE changes_active ALTER COLUMN item_id DROP NOT NULL;

-- 4. Replace cascade-delete triggers with SET NULL behavior
-- The old triggers explicitly DELETE history/changes rows — override them
CREATE OR REPLACE FUNCTION fn_cascade_delete_history_on_item_delete()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET item_id = NULL WHERE item_id = OLD.id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION fn_cascade_delete_changes_on_item_delete()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE item_event_changes SET item_id = NULL WHERE item_id = OLD.id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_cascade_delete_history_on_item_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_history_on_item_delete() TO db_app;

ALTER FUNCTION fn_cascade_delete_changes_on_item_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_changes_on_item_delete() TO db_app;

-- pg_temp functions are auto-dropped at end of session

-- Note: transactions.item_id keeps ON DELETE CASCADE — active transactions
-- are meaningless without their item. Archived transactions (in_history=true)
-- are linked via history_id, so they'll be orphaned but the history record
-- (now preserved) still has the denormalized data.
