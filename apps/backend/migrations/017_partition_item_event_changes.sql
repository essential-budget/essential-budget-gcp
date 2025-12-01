-- ============================================================================
-- ITEM_EVENT_CHANGES TABLE PARTITIONING
-- ============================================================================
-- This migration implements two-level partitioning for the item_event_changes
-- table, matching the transactions table partitioning strategy.
--
-- Architecture:
--   Level 1: List partition by in_history (hot/cold split)
--     - changes_active (in_history = false) - ~2% of data, fast planner queries
--     - changes_archived (in_history = true) - ~98% of data
--
--   Level 2: Hash sub-partition changes_archived by budget_id (128 partitions)
--     - History/undo operations scan 1/128th of archived data
--     - All changes for a budget co-located in one partition
--
-- Performance impact:
--   - Planner queries: ~50x faster (scan 2% instead of 100%)
--   - History/undo: ~130x faster (scan 0.77% instead of 100%)
--
-- See docs/architecture/database-partitioning.md for full details.
-- ============================================================================

-- ============================================================================
-- STEP 1: Create partitioned table structure
-- ============================================================================

CREATE TABLE item_event_changes_partitioned (
  id UUID NOT NULL DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL,
  item_id UUID NOT NULL,
  position INTEGER NOT NULL,
  name TEXT,
  description TEXT,
  category_id UUID,
  account_id UUID,
  transfer_to_account_id UUID,
  sort_order NUMERIC(15, 8),
  amount INTEGER,
  status CHAR(1) CHECK (status IN ('S', 'P', 'R', 'D')),
  pay_on_date DATE,
  paid_date DATE,
  in_history BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Partition keys must be in PK: (id, in_history, budget_id)
  PRIMARY KEY (id, in_history, budget_id)
) PARTITION BY LIST (in_history);

-- ============================================================================
-- STEP 2: Create active partition (no sub-partitioning - small, fast)
-- ============================================================================

CREATE TABLE changes_active PARTITION OF item_event_changes_partitioned
  FOR VALUES IN (false);

-- ============================================================================
-- STEP 3: Create archived partition with hash sub-partitioning by budget_id
-- ============================================================================

CREATE TABLE changes_archived PARTITION OF item_event_changes_partitioned
  FOR VALUES IN (true)
  PARTITION BY HASH (budget_id);

-- ============================================================================
-- STEP 4: Create 128 hash sub-partitions for archived data
-- ============================================================================

DO $$
BEGIN
  FOR i IN 0..127 LOOP
    EXECUTE format(
      'CREATE TABLE changes_archived_p%s PARTITION OF changes_archived
       FOR VALUES WITH (MODULUS 128, REMAINDER %s)',
      lpad(i::text, 3, '0'), i
    );
  END LOOP;
END $$;

-- ============================================================================
-- STEP 5: Create indexes on active partition (hot path - planner queries)
-- ============================================================================

CREATE INDEX idx_changes_active_budget ON changes_active(budget_id);
CREATE INDEX idx_changes_active_item_pos ON changes_active(item_id, position);
CREATE INDEX idx_changes_active_pay_date ON changes_active(pay_on_date) WHERE pay_on_date IS NOT NULL;

-- ============================================================================
-- STEP 6: Create indexes on archived partition (propagated to all 128 sub-partitions)
-- ============================================================================

CREATE INDEX idx_changes_archived_budget ON changes_archived(budget_id);
CREATE INDEX idx_changes_archived_item_pos ON changes_archived(item_id, position);

-- ============================================================================
-- STEP 7: Create unique constraint (must include all partition keys)
-- ============================================================================

-- The original unique constraint was (item_id, position)
-- We must include ALL partition keys: in_history (level 1) AND budget_id (level 2)
-- Note: This allows the same (item_id, position) in both active and archived,
-- which is correct - a change moves from active to archived on resolution
ALTER TABLE item_event_changes_partitioned
  ADD CONSTRAINT unique_changes_partitioned
  UNIQUE (item_id, position, in_history, budget_id);

-- ============================================================================
-- STEP 8: Migrate data
-- ============================================================================

INSERT INTO item_event_changes_partitioned (
  id, budget_id, item_id, position, name, description,
  category_id, account_id, transfer_to_account_id, sort_order,
  amount, status, pay_on_date, paid_date, in_history,
  created_at, updated_at
)
SELECT
  id, budget_id, item_id, position, name, description,
  category_id, account_id, transfer_to_account_id, sort_order,
  amount, status, pay_on_date, paid_date, in_history,
  created_at, updated_at
FROM item_event_changes;

-- ============================================================================
-- STEP 9: Verify migration integrity
-- ============================================================================

DO $$
DECLARE
  v_old_count BIGINT;
  v_new_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO v_old_count FROM item_event_changes;
  SELECT COUNT(*) INTO v_new_count FROM item_event_changes_partitioned;

  IF v_old_count != v_new_count THEN
    RAISE EXCEPTION 'Row count mismatch: old=%, new=%', v_old_count, v_new_count;
  END IF;

  RAISE NOTICE 'Migration verified: % rows migrated successfully', v_new_count;
END $$;

-- ============================================================================
-- STEP 10: Atomic table swap
-- ============================================================================

ALTER TABLE item_event_changes RENAME TO item_event_changes_old;
ALTER TABLE item_event_changes_partitioned RENAME TO item_event_changes;

-- ============================================================================
-- STEP 11: Add foreign keys on active partition
-- ============================================================================

-- Note: Foreign keys can only be added to leaf partitions, not parent table
ALTER TABLE changes_active
  ADD CONSTRAINT fk_changes_active_budget FOREIGN KEY (budget_id)
  REFERENCES budgets(id) ON DELETE CASCADE;

ALTER TABLE changes_active
  ADD CONSTRAINT fk_changes_active_item FOREIGN KEY (item_id)
  REFERENCES items(id) ON DELETE CASCADE;

ALTER TABLE changes_active
  ADD CONSTRAINT fk_changes_active_category FOREIGN KEY (category_id)
  REFERENCES categories(id) ON DELETE SET NULL;

ALTER TABLE changes_active
  ADD CONSTRAINT fk_changes_active_account FOREIGN KEY (account_id)
  REFERENCES accounts(id) ON DELETE SET NULL;

ALTER TABLE changes_active
  ADD CONSTRAINT fk_changes_active_xfr_account FOREIGN KEY (transfer_to_account_id)
  REFERENCES accounts(id) ON DELETE SET NULL;

-- ============================================================================
-- STEP 12: Add comments
-- ============================================================================

COMMENT ON TABLE item_event_changes IS
'Partitioned table for item event changes. Level 1: in_history (hot/cold). Level 2: budget_id hash (128 sub-partitions for archived).';

COMMENT ON TABLE changes_active IS
'Active item event changes (in_history = false). ~2% of data. No sub-partitioning for fast planner queries.';

COMMENT ON TABLE changes_archived IS
'Archived item event changes (in_history = true). ~98% of data. Hash sub-partitioned by budget_id into 128 partitions.';

-- ============================================================================
-- NOTES:
-- ============================================================================
--
-- Rollback (if needed within 48 hours):
--   BEGIN;
--     DROP TABLE item_event_changes CASCADE;
--     ALTER TABLE item_event_changes_old RENAME TO item_event_changes;
--   COMMIT;
--
-- After 48 hours of successful operation:
--   DROP TABLE item_event_changes_old;
--
-- Query behavior:
--   - Active queries (planner): Automatically prune to changes_active partition
--   - Archived queries (history/undo): Include budget_id for sub-partition pruning
--
-- All existing queries already filter by budget_id, so partition pruning
-- is automatic for archived data.
-- ============================================================================
