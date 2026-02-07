-- Migration: Add version columns for optimistic locking
-- Purpose: Enable conflict detection when multiple users edit the same entity

-- ============================================================================
-- STEP 1: Create version increment trigger function
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_increment_version()
RETURNS TRIGGER AS $$
BEGIN
  -- Only bump version + updated_at when the row actually changes.
  -- Since this is a BEFORE UPDATE trigger, NEW contains the proposed values
  -- from the SET clause. If no column changed, this is a no-op update and
  -- we skip the bump. The trigger also sets updated_at so that UPDATE
  -- statements don't need to include "updated_at = NOW()" — this prevents
  -- double version bumps when multiple UPDATEs run in the same transaction.
  IF NEW IS DISTINCT FROM OLD THEN
    NEW.version := COALESCE(OLD.version, 0) + 1;
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_increment_version() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_increment_version() TO db_app;

-- ============================================================================
-- STEP 2: Add version columns to entity tables
-- ============================================================================

-- Items table
ALTER TABLE items ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- Accounts table
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- Categories table
ALTER TABLE categories ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- Budgets table
ALTER TABLE budgets ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- Item event changes table
ALTER TABLE item_event_changes ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

-- ============================================================================
-- STEP 3: Create version increment triggers
-- ============================================================================

-- Items trigger
DROP TRIGGER IF EXISTS tr_items_version ON items;
CREATE TRIGGER tr_items_version
  BEFORE UPDATE ON items
  FOR EACH ROW
  EXECUTE FUNCTION fn_increment_version();

-- Accounts trigger
DROP TRIGGER IF EXISTS tr_accounts_version ON accounts;
CREATE TRIGGER tr_accounts_version
  BEFORE UPDATE ON accounts
  FOR EACH ROW
  EXECUTE FUNCTION fn_increment_version();

-- Categories trigger
DROP TRIGGER IF EXISTS tr_categories_version ON categories;
CREATE TRIGGER tr_categories_version
  BEFORE UPDATE ON categories
  FOR EACH ROW
  EXECUTE FUNCTION fn_increment_version();

-- Budgets trigger
DROP TRIGGER IF EXISTS tr_budgets_version ON budgets;
CREATE TRIGGER tr_budgets_version
  BEFORE UPDATE ON budgets
  FOR EACH ROW
  EXECUTE FUNCTION fn_increment_version();

-- Item event changes trigger
DROP TRIGGER IF EXISTS tr_item_event_changes_version ON item_event_changes;
CREATE TRIGGER tr_item_event_changes_version
  BEFORE UPDATE ON item_event_changes
  FOR EACH ROW
  EXECUTE FUNCTION fn_increment_version();

-- NOTE: Composite indexes on (id, version) are NOT needed.
-- The primary key index on `id` efficiently handles single-row lookups.
-- The version equality check operates on the single returned row and
-- does not benefit from a composite index.
