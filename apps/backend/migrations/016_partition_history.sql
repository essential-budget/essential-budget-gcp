-- ============================================================================
-- HISTORY TABLE PARTITIONING
-- ============================================================================
-- This migration implements hash partitioning for the history table
-- to support 5M MAU with billions of rows.
--
-- Architecture:
--   Hash partition by budget_id (128 partitions)
--   - All history for a budget co-located in one partition
--   - Queries always filter by budget_id, so partition pruning is automatic
--
-- Unlike transactions, history has no hot/cold split (all records are "archived")
-- so we use single-level hash partitioning.
--
-- Performance impact:
--   - History queries: ~130x faster (scan 0.77% instead of 100%)
--   - Index sizes: 128 smaller indexes fit in memory
--   - Maintenance: VACUUM runs in parallel per partition
--
-- See docs/architecture/database-partitioning.md for full details.
-- ============================================================================

-- ============================================================================
-- STEP 1: Create partitioned table structure
-- ============================================================================

CREATE TABLE history_partitioned (
  id UUID NOT NULL DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL,
  item_id UUID NOT NULL,
  position INTEGER NOT NULL,
  status CHAR(1) NOT NULL CHECK (status IN ('R', 'D')),
  due_date DATE NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  amount INTEGER NOT NULL,
  budgeted_amount INTEGER,
  paid_date DATE,
  account_id UUID,
  account_name TEXT,
  transfer_to_account_id UUID,
  transfer_to_account_name TEXT,
  category_id UUID,
  category_type CHAR(1) CHECK (category_type IN ('I', 'E', 'T')),
  category_name TEXT,
  foreground_color TEXT,
  background_color TEXT,
  icon_name TEXT,
  item_hash TEXT,
  account_hash TEXT,
  category_hash TEXT,
  transaction_hash TEXT,
  change_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  search_text TEXT,
  search_vector tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(search_text, ''))
  ) STORED,
  -- Partition key must be in PK: (id, budget_id)
  PRIMARY KEY (id, budget_id)
) PARTITION BY HASH (budget_id);

-- ============================================================================
-- STEP 2: Create 128 hash partitions
-- ============================================================================

DO $$
BEGIN
  FOR i IN 0..127 LOOP
    EXECUTE format(
      'CREATE TABLE history_p%s PARTITION OF history_partitioned
       FOR VALUES WITH (MODULUS 128, REMAINDER %s)',
      lpad(i::text, 3, '0'), i
    );
  END LOOP;
END $$;

-- ============================================================================
-- STEP 3: Create indexes (propagated to all 128 partitions)
-- ============================================================================

-- Primary query pattern: load history by budget, ordered by date
CREATE INDEX idx_history_part_budget_created ON history_partitioned(budget_id, created_at DESC);

-- Status filtering within budget
CREATE INDEX idx_history_part_budget_status_created ON history_partitioned(budget_id, status, created_at DESC);

-- Item lookup (for undo validation)
CREATE INDEX idx_history_part_item ON history_partitioned(item_id);

-- Due date range queries
CREATE INDEX idx_history_part_budget_due ON history_partitioned(budget_id, due_date);

-- Change ID lookup (for undo)
CREATE INDEX idx_history_part_change ON history_partitioned(change_id) WHERE change_id IS NOT NULL;

-- FIFO deletion for retention (oldest first within budget)
CREATE INDEX idx_history_part_budget_created_asc ON history_partitioned(budget_id, created_at ASC);

-- Full-text search index
CREATE INDEX idx_history_part_search ON history_partitioned USING GIN(search_vector);

-- ============================================================================
-- STEP 4: Migrate data
-- ============================================================================

INSERT INTO history_partitioned (
  id, budget_id, item_id, position, status, due_date,
  name, description, amount, budgeted_amount, paid_date,
  account_id, account_name, transfer_to_account_id, transfer_to_account_name,
  category_id, category_type, category_name,
  foreground_color, background_color, icon_name,
  item_hash, account_hash, category_hash, transaction_hash,
  change_id, created_at, search_text
)
SELECT
  id, budget_id, item_id, position, status, due_date,
  name, description, amount, budgeted_amount, paid_date,
  account_id, account_name, transfer_to_account_id, transfer_to_account_name,
  category_id, category_type, category_name,
  foreground_color, background_color, icon_name,
  item_hash, account_hash, category_hash, transaction_hash,
  change_id, created_at, search_text
FROM history;

-- ============================================================================
-- STEP 5: Verify migration integrity
-- ============================================================================

DO $$
DECLARE
  v_old_count BIGINT;
  v_new_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO v_old_count FROM history;
  SELECT COUNT(*) INTO v_new_count FROM history_partitioned;

  IF v_old_count != v_new_count THEN
    RAISE EXCEPTION 'Row count mismatch: old=%, new=%', v_old_count, v_new_count;
  END IF;

  RAISE NOTICE 'Migration verified: % rows migrated successfully', v_new_count;
END $$;

-- ============================================================================
-- STEP 6: Atomic table swap
-- ============================================================================

ALTER TABLE history RENAME TO history_old;
ALTER TABLE history_partitioned RENAME TO history;

-- ============================================================================
-- STEP 7: Foreign key notes
-- ============================================================================

-- Note: transactions.history_id has no FK constraint to history table.
-- This is intentional - the original schema never had this FK.
-- Application-level integrity is used because:
-- 1. history_id is only set during atomic resolution (single transaction)
-- 2. CASCADE delete is handled by application when history is undone
-- 3. Orphaned transactions are cleaned up by retention jobs

-- ============================================================================
-- STEP 8: Recreate triggers on partitioned table
-- ============================================================================

-- History retention trigger was on the old table (now history_old)
-- Recreate it on the new partitioned table
CREATE TRIGGER trigger_enforce_history_retention
  AFTER INSERT ON history
  FOR EACH ROW
  EXECUTE FUNCTION fn_trigger_enforce_history_retention();

COMMENT ON TRIGGER trigger_enforce_history_retention ON history IS
'Enforces history retention limits per user subscription tier after each insert';

-- ============================================================================
-- STEP 9: Add comments
-- ============================================================================

COMMENT ON TABLE history IS
'Partitioned table for resolved/deleted budget item events. Hash partitioned by budget_id into 128 partitions for query performance at scale.';

-- ============================================================================
-- NOTES:
-- ============================================================================
--
-- Rollback (if needed within 48 hours):
--   BEGIN;
--     DROP TABLE history CASCADE;
--     ALTER TABLE history_old RENAME TO history;
--   COMMIT;
--
-- After 48 hours of successful operation:
--   DROP TABLE history_old;
--
-- Query behavior:
--   All history queries already filter by budget_id, so partition pruning
--   is automatic. No repository changes needed for pruning.
--
-- Foreign key note:
--   - transactions.history_id never had an FK constraint (by design)
--   - Application code handles referential integrity
--   - This works because history_id is only set atomically during
--     resolution and cleared atomically during undo
--
-- ============================================================================
