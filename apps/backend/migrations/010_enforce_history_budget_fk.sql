-- ============================================================================
-- ENFORCE REFERENTIAL INTEGRITY FOR ALL PARTITIONED TABLES
-- ============================================================================
-- PostgreSQL partitioned tables cannot have foreign key constraints.
-- This migration adds triggers to enforce referential integrity equivalent
-- to the FK constraints on the legacy _old tables.
--
-- Partitioned tables: history, item_event_changes, transactions
--
-- FK Relationships (from *_old tables):
--
-- history:
--   budget_id              → budgets.id     (ON DELETE CASCADE)
--   item_id                → items.id       (ON DELETE CASCADE)
--   account_id             → accounts.id    (ON DELETE SET NULL)
--   category_id            → categories.id  (ON DELETE SET NULL)
--   change_id              → item_event_changes.id (ON DELETE SET NULL)
--   transfer_to_account_id → accounts.id    (ON DELETE SET NULL)
--
-- item_event_changes:
--   budget_id              → budgets.id     (ON DELETE CASCADE)
--   item_id                → items.id       (ON DELETE CASCADE)
--   account_id             → accounts.id    (ON DELETE SET NULL)
--   category_id            → categories.id  (ON DELETE SET NULL)
--   transfer_to_account_id → accounts.id    (ON DELETE SET NULL)
--
-- transactions:
--   budget_id              → budgets.id     (ON DELETE CASCADE)
--   item_id                → items.id       (ON DELETE CASCADE)
--   history_id             → history.id     (ON DELETE CASCADE)
--
-- Migration 092 already handles: CASCADE DELETE for budget_id on all 3 tables
-- This migration adds: INSERT validation + CASCADE DELETE for other FKs
-- ============================================================================

-- ============================================================================
-- PART 1: INSERT VALIDATION TRIGGERS
-- ============================================================================
-- These triggers run BEFORE INSERT to validate that referenced rows exist.
-- For nullable FK columns, we only validate when the value is NOT NULL.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1A. HISTORY TABLE - INSERT VALIDATION
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fn_validate_history_fk_on_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- budget_id is required and must exist (CASCADE relationship)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: budget_id % does not exist in budgets', NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  -- item_id is required and must exist (CASCADE relationship)
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = NEW.item_id) THEN
    RAISE EXCEPTION 'Foreign key violation: item_id % does not exist in items', NEW.item_id
      USING ERRCODE = '23503';
  END IF;

  -- account_id is optional, validate only if provided (SET NULL relationship)
  IF NEW.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id) THEN
    RAISE EXCEPTION 'Foreign key violation: account_id % does not exist in accounts', NEW.account_id
      USING ERRCODE = '23503';
  END IF;

  -- category_id is optional, validate only if provided (SET NULL relationship)
  IF NEW.category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM categories WHERE id = NEW.category_id) THEN
    RAISE EXCEPTION 'Foreign key violation: category_id % does not exist in categories', NEW.category_id
      USING ERRCODE = '23503';
  END IF;

  -- transfer_to_account_id is optional, validate only if provided (SET NULL relationship)
  IF NEW.transfer_to_account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.transfer_to_account_id) THEN
    RAISE EXCEPTION 'Foreign key violation: transfer_to_account_id % does not exist in accounts', NEW.transfer_to_account_id
      USING ERRCODE = '23503';
  END IF;

  -- change_id is optional, validate only if provided (SET NULL relationship)
  -- Note: References item_event_changes (partitioned), so we check that table
  IF NEW.change_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM item_event_changes WHERE id = NEW.change_id) THEN
    RAISE EXCEPTION 'Foreign key violation: change_id % does not exist in item_event_changes', NEW.change_id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION fn_validate_history_fk_on_insert() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_validate_history_fk_on_insert() TO db_app;

COMMENT ON FUNCTION fn_validate_history_fk_on_insert IS
  'Validates all foreign key references before inserting into history table. Required because partitioned tables cannot have FK constraints.';

DROP TRIGGER IF EXISTS trigger_validate_history_fk_on_insert ON history;
CREATE TRIGGER trigger_validate_history_fk_on_insert
  BEFORE INSERT ON history
  FOR EACH ROW
  EXECUTE FUNCTION fn_validate_history_fk_on_insert();

-- Drop old single-column trigger if it exists (from earlier version of this migration)
DROP TRIGGER IF EXISTS trigger_validate_history_budget_exists ON history;
DROP FUNCTION IF EXISTS fn_validate_history_budget_exists();

-- ----------------------------------------------------------------------------
-- 1B. ITEM_EVENT_CHANGES TABLE - INSERT VALIDATION
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fn_validate_changes_fk_on_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- budget_id is required and must exist (CASCADE relationship)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: budget_id % does not exist in budgets', NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  -- item_id is required and must exist (CASCADE relationship)
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = NEW.item_id) THEN
    RAISE EXCEPTION 'Foreign key violation: item_id % does not exist in items', NEW.item_id
      USING ERRCODE = '23503';
  END IF;

  -- account_id is optional (SET NULL relationship)
  IF NEW.account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.account_id) THEN
    RAISE EXCEPTION 'Foreign key violation: account_id % does not exist in accounts', NEW.account_id
      USING ERRCODE = '23503';
  END IF;

  -- category_id is optional (SET NULL relationship)
  IF NEW.category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM categories WHERE id = NEW.category_id) THEN
    RAISE EXCEPTION 'Foreign key violation: category_id % does not exist in categories', NEW.category_id
      USING ERRCODE = '23503';
  END IF;

  -- transfer_to_account_id is optional (SET NULL relationship)
  IF NEW.transfer_to_account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts WHERE id = NEW.transfer_to_account_id) THEN
    RAISE EXCEPTION 'Foreign key violation: transfer_to_account_id % does not exist in accounts', NEW.transfer_to_account_id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION fn_validate_changes_fk_on_insert() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_validate_changes_fk_on_insert() TO db_app;

COMMENT ON FUNCTION fn_validate_changes_fk_on_insert IS
  'Validates all foreign key references before inserting into item_event_changes table.';

DROP TRIGGER IF EXISTS trigger_validate_changes_fk_on_insert ON item_event_changes;
CREATE TRIGGER trigger_validate_changes_fk_on_insert
  BEFORE INSERT ON item_event_changes
  FOR EACH ROW
  EXECUTE FUNCTION fn_validate_changes_fk_on_insert();

-- Drop old single-column trigger if it exists
DROP TRIGGER IF EXISTS trigger_validate_changes_budget_exists ON item_event_changes;
DROP FUNCTION IF EXISTS fn_validate_changes_budget_exists();

-- ----------------------------------------------------------------------------
-- 1C. TRANSACTIONS TABLE - INSERT VALIDATION
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fn_validate_transactions_fk_on_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- budget_id is required and must exist (CASCADE relationship)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: budget_id % does not exist in budgets', NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  -- item_id is required and must exist (CASCADE relationship)
  IF NOT EXISTS (SELECT 1 FROM items WHERE id = NEW.item_id) THEN
    RAISE EXCEPTION 'Foreign key violation: item_id % does not exist in items', NEW.item_id
      USING ERRCODE = '23503';
  END IF;

  -- history_id is optional, validate only if provided (CASCADE relationship)
  -- Note: References history (partitioned), so we check that table
  IF NEW.history_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM history WHERE id = NEW.history_id) THEN
    RAISE EXCEPTION 'Foreign key violation: history_id % does not exist in history', NEW.history_id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION fn_validate_transactions_fk_on_insert() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_validate_transactions_fk_on_insert() TO db_app;

COMMENT ON FUNCTION fn_validate_transactions_fk_on_insert IS
  'Validates all foreign key references before inserting into transactions table.';

DROP TRIGGER IF EXISTS trigger_validate_transactions_fk_on_insert ON transactions;
CREATE TRIGGER trigger_validate_transactions_fk_on_insert
  BEFORE INSERT ON transactions
  FOR EACH ROW
  EXECUTE FUNCTION fn_validate_transactions_fk_on_insert();

-- Drop old single-column trigger if it exists
DROP TRIGGER IF EXISTS trigger_validate_transactions_budget_exists ON transactions;
DROP FUNCTION IF EXISTS fn_validate_transactions_budget_exists();

-- ============================================================================
-- PART 2: CASCADE DELETE TRIGGERS FOR item_id
-- ============================================================================
-- When an item is deleted, cascade delete to partitioned tables.
-- (budget_id cascade is already handled by migration 092)
--
-- OPTIMIZATION: If the item's budget no longer exists, the budget cascade
-- triggers already deleted these records. Skip redundant deletes.
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_cascade_delete_history_on_item_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Skip if budget is being deleted (budget cascade already handled this)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  DELETE FROM history WHERE item_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_history_on_item_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_history_on_item_delete() TO db_app;

DROP TRIGGER IF EXISTS trigger_cascade_delete_history_on_item_delete ON items;
CREATE TRIGGER trigger_cascade_delete_history_on_item_delete
  BEFORE DELETE ON items
  FOR EACH ROW
  EXECUTE FUNCTION fn_cascade_delete_history_on_item_delete();

-- item_event_changes cascade on item delete
CREATE OR REPLACE FUNCTION fn_cascade_delete_changes_on_item_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Skip if budget is being deleted (budget cascade already handled this)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  DELETE FROM item_event_changes WHERE item_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_changes_on_item_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_changes_on_item_delete() TO db_app;

DROP TRIGGER IF EXISTS trigger_cascade_delete_changes_on_item_delete ON items;
CREATE TRIGGER trigger_cascade_delete_changes_on_item_delete
  BEFORE DELETE ON items
  FOR EACH ROW
  EXECUTE FUNCTION fn_cascade_delete_changes_on_item_delete();

-- transactions cascade on item delete
CREATE OR REPLACE FUNCTION fn_cascade_delete_transactions_on_item_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Skip if budget is being deleted (budget cascade already handled this)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  DELETE FROM transactions WHERE item_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_transactions_on_item_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_transactions_on_item_delete() TO db_app;

DROP TRIGGER IF EXISTS trigger_cascade_delete_transactions_on_item_delete ON items;
CREATE TRIGGER trigger_cascade_delete_transactions_on_item_delete
  BEFORE DELETE ON items
  FOR EACH ROW
  EXECUTE FUNCTION fn_cascade_delete_transactions_on_item_delete();

-- ============================================================================
-- PART 3: CASCADE DELETE FOR history_id IN TRANSACTIONS
-- ============================================================================
-- When a history record is deleted, cascade delete transactions that reference it.
--
-- OPTIMIZATION: If the history's budget no longer exists, the budget cascade
-- triggers already deleted transactions. Skip redundant deletes.
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_cascade_delete_transactions_on_history_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Skip if budget is being deleted (budget cascade already handled this)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  DELETE FROM transactions WHERE history_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_transactions_on_history_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_transactions_on_history_delete() TO db_app;

DROP TRIGGER IF EXISTS trigger_cascade_delete_transactions_on_history_delete ON history;
CREATE TRIGGER trigger_cascade_delete_transactions_on_history_delete
  BEFORE DELETE ON history
  FOR EACH ROW
  EXECUTE FUNCTION fn_cascade_delete_transactions_on_history_delete();

-- ============================================================================
-- PART 4: SET NULL TRIGGERS FOR OPTIONAL FK COLUMNS
-- ============================================================================
-- When referenced rows are deleted, set the FK column to NULL instead of
-- cascading the delete.
--
-- OPTIMIZATION: If the account/category's budget no longer exists, the budget
-- cascade triggers already deleted history/changes. Skip redundant updates.
-- ============================================================================

-- When an account is deleted, set account_id and transfer_to_account_id to NULL
CREATE OR REPLACE FUNCTION fn_set_null_on_account_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Skip if budget is being deleted (history/changes already deleted)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET account_id = NULL WHERE account_id = OLD.id;
  UPDATE history SET transfer_to_account_id = NULL WHERE transfer_to_account_id = OLD.id;
  UPDATE item_event_changes SET account_id = NULL WHERE account_id = OLD.id;
  UPDATE item_event_changes SET transfer_to_account_id = NULL WHERE transfer_to_account_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_set_null_on_account_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_set_null_on_account_delete() TO db_app;

DROP TRIGGER IF EXISTS trigger_set_null_partitioned_on_account_delete ON accounts;
CREATE TRIGGER trigger_set_null_partitioned_on_account_delete
  BEFORE DELETE ON accounts
  FOR EACH ROW
  EXECUTE FUNCTION fn_set_null_on_account_delete();

-- When a category is deleted, set category_id to NULL
CREATE OR REPLACE FUNCTION fn_set_null_on_category_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Skip if budget is being deleted (history/changes already deleted)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET category_id = NULL WHERE category_id = OLD.id;
  UPDATE item_event_changes SET category_id = NULL WHERE category_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_set_null_on_category_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_set_null_on_category_delete() TO db_app;

DROP TRIGGER IF EXISTS trigger_set_null_partitioned_on_category_delete ON categories;
CREATE TRIGGER trigger_set_null_partitioned_on_category_delete
  BEFORE DELETE ON categories
  FOR EACH ROW
  EXECUTE FUNCTION fn_set_null_on_category_delete();

-- When an item_event_changes record is deleted, set change_id to NULL in history
CREATE OR REPLACE FUNCTION fn_set_null_on_changes_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Skip if budget is being deleted (history already deleted)
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET change_id = NULL WHERE change_id = OLD.id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_set_null_on_changes_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_set_null_on_changes_delete() TO db_app;

DROP TRIGGER IF EXISTS trigger_set_null_history_on_changes_delete ON item_event_changes;
CREATE TRIGGER trigger_set_null_history_on_changes_delete
  BEFORE DELETE ON item_event_changes
  FOR EACH ROW
  EXECUTE FUNCTION fn_set_null_on_changes_delete();

-- ============================================================================
-- PART 5: CLEAN UP ORPHANED RECORDS
-- ============================================================================

-- Delete history records with non-existent budget_id or item_id
DELETE FROM history h
WHERE NOT EXISTS (SELECT 1 FROM budgets b WHERE b.id = h.budget_id)
   OR NOT EXISTS (SELECT 1 FROM items i WHERE i.id = h.item_id);

-- Delete item_event_changes records with non-existent budget_id or item_id
DELETE FROM item_event_changes c
WHERE NOT EXISTS (SELECT 1 FROM budgets b WHERE b.id = c.budget_id)
   OR NOT EXISTS (SELECT 1 FROM items i WHERE i.id = c.item_id);

-- Delete transactions records with non-existent budget_id or item_id
DELETE FROM transactions t
WHERE NOT EXISTS (SELECT 1 FROM budgets b WHERE b.id = t.budget_id)
   OR NOT EXISTS (SELECT 1 FROM items i WHERE i.id = t.item_id);

-- Set NULL for orphaned optional FK references
UPDATE history SET account_id = NULL WHERE account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = history.account_id);
UPDATE history SET transfer_to_account_id = NULL WHERE transfer_to_account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = history.transfer_to_account_id);
UPDATE history SET category_id = NULL WHERE category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.id = history.category_id);
UPDATE history SET change_id = NULL WHERE change_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM item_event_changes c WHERE c.id = history.change_id);

UPDATE item_event_changes SET account_id = NULL WHERE account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = item_event_changes.account_id);
UPDATE item_event_changes SET transfer_to_account_id = NULL WHERE transfer_to_account_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id = item_event_changes.transfer_to_account_id);
UPDATE item_event_changes SET category_id = NULL WHERE category_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM categories c WHERE c.id = item_event_changes.category_id);

UPDATE transactions SET history_id = NULL WHERE history_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM history h WHERE h.id = transactions.history_id);

-- ============================================================================
-- SUMMARY
-- ============================================================================
-- Partitioned tables now have full referential integrity via triggers:
--
-- INSERT VALIDATION (BEFORE INSERT):
--   - history: budget_id, item_id (required); account_id, category_id,
--              transfer_to_account_id, change_id (optional, validated if provided)
--   - item_event_changes: budget_id, item_id (required); account_id,
--              category_id, transfer_to_account_id (optional, validated if provided)
--   - transactions: budget_id, item_id (required); history_id (optional)
--
-- CASCADE DELETE (BEFORE DELETE - delete child when parent deleted):
--   - budget deleted → history, item_event_changes, transactions deleted
--     (handled by migration 092 triggers on budgets table)
--   - item deleted → history, item_event_changes, transactions deleted
--     (handled by this migration's triggers on items table)
--   - history deleted → transactions deleted
--     (handled by this migration's trigger on history table)
--
-- SET NULL (BEFORE DELETE - set FK to NULL when parent deleted):
--   - account deleted → account_id, transfer_to_account_id set to NULL
--   - category deleted → category_id set to NULL
--   - item_event_changes deleted → change_id set to NULL in history
--
-- OPTIMIZATION:
--   All cascade delete and SET NULL triggers check if the parent budget still
--   exists before performing their work. If the budget doesn't exist, it means
--   the budget's BEFORE DELETE triggers already cleaned up the partitioned
--   tables, so we skip redundant deletes/updates. This prevents wasted work
--   when deleting a budget (which cascades to items, accounts, categories).
--
-- TRIGGER EXECUTION ORDER (budget delete):
--   1. Budget BEFORE DELETE triggers fire (migration 092)
--      → DELETE FROM history/changes/transactions WHERE budget_id = X
--   2. Budget row deleted
--   3. FK CASCADE deletes items, accounts, categories
--   4. Item/account/category BEFORE DELETE triggers fire (this migration)
--      → Check: budget exists? NO → skip (already cleaned up)
--   Result: No redundant queries
-- ============================================================================
