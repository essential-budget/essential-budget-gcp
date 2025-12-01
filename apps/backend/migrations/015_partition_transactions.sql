-- ============================================================================
-- TRANSACTIONS TABLE PARTITIONING
-- ============================================================================
-- This migration implements two-level partitioning for the transactions table
-- to support 5M MAU with billions of rows.
--
-- Architecture:
--   Level 1: List partition by in_history (hot/cold split)
--     - transactions_active (in_history = false) - ~2% of data, fast planner queries
--     - transactions_archived (in_history = true) - ~98% of data
--
--   Level 2: Hash sub-partition transactions_archived by budget_id (128 partitions)
--     - History searches scan 1/128th of archived data
--     - All transactions for a budget co-located in one partition
--
-- Why budget_id (not user_id)?
--   - Budgets can be shared (up to 100 users) or public (unlimited)
--   - Partitioning by budget_id ensures all users hit the same partition
--   - Budget context is always available in queries
--
-- Performance impact:
--   - Planner queries: ~50x faster (scan 2% instead of 100%)
--   - History searches: ~130x faster (scan 0.77% instead of 100%)
--
-- See docs/architecture/database-partitioning.md for full details.
-- ============================================================================

-- ============================================================================
-- STEP 1: Create partitioned table structure with budget_id denormalization
-- ============================================================================

CREATE TABLE transactions_partitioned (
  id UUID NOT NULL DEFAULT uuid_generate_v4(),
  budget_id UUID NOT NULL,  -- DENORMALIZED: enables hash sub-partitioning
  item_id UUID NOT NULL,
  position INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  date DATE NOT NULL,
  description TEXT,
  source transaction_source NOT NULL DEFAULT 'manual',
  hash VARCHAR(64),
  in_history BOOLEAN NOT NULL DEFAULT false,
  history_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Partition keys must be in PK: (id, in_history, budget_id)
  PRIMARY KEY (id, in_history, budget_id)
) PARTITION BY LIST (in_history);

-- ============================================================================
-- STEP 2: Create active partition (no sub-partitioning - small, fast)
-- ============================================================================

CREATE TABLE transactions_active PARTITION OF transactions_partitioned
  FOR VALUES IN (false);

-- ============================================================================
-- STEP 3: Create archived partition with hash sub-partitioning by budget_id
-- ============================================================================

CREATE TABLE transactions_archived PARTITION OF transactions_partitioned
  FOR VALUES IN (true)
  PARTITION BY HASH (budget_id);

-- ============================================================================
-- STEP 4: Create 128 hash sub-partitions for archived data
-- ============================================================================

DO $$
BEGIN
  FOR i IN 0..127 LOOP
    EXECUTE format(
      'CREATE TABLE transactions_archived_p%s PARTITION OF transactions_archived
       FOR VALUES WITH (MODULUS 128, REMAINDER %s)',
      lpad(i::text, 3, '0'), i
    );
  END LOOP;
END $$;

-- ============================================================================
-- STEP 5: Create indexes on active partition (hot path - item event queries)
-- ============================================================================

CREATE INDEX idx_tx_active_item_pos ON transactions_active(item_id, position);
CREATE INDEX idx_tx_active_budget ON transactions_active(budget_id);
CREATE INDEX idx_tx_active_date ON transactions_active(date);
CREATE INDEX idx_tx_active_hash ON transactions_active(hash) WHERE hash IS NOT NULL;

-- ============================================================================
-- STEP 6: Create indexes on archived partition (propagated to all 128 sub-partitions)
-- ============================================================================

CREATE INDEX idx_tx_archived_budget_history ON transactions_archived(budget_id, history_id);
CREATE INDEX idx_tx_archived_budget_date ON transactions_archived(budget_id, date);
CREATE INDEX idx_tx_archived_item_pos ON transactions_archived(item_id, position);
CREATE INDEX idx_tx_archived_hash ON transactions_archived(hash) WHERE hash IS NOT NULL;

-- ============================================================================
-- STEP 7: Create unique constraint (must include all partition keys)
-- ============================================================================

-- Note: The original unique constraint was (item_id, position, date, amount, description)
-- We must include partition keys, so we add budget_id and in_history
ALTER TABLE transactions_partitioned
  ADD CONSTRAINT unique_tx_partitioned
  UNIQUE (budget_id, item_id, position, date, amount, in_history, description);

-- ============================================================================
-- STEP 8: Migrate data with budget_id resolution
-- ============================================================================

-- Insert all data from old table, resolving budget_id for each transaction
-- Active transactions: budget_id from item.budget_id
-- Archived transactions: budget_id from history.budget_id (fallback to item if history missing)
INSERT INTO transactions_partitioned (
  id, budget_id, item_id, position, amount, date, description,
  source, hash, in_history, history_id, created_at
)
SELECT
  t.id,
  COALESCE(
    -- For archived transactions with history_id: get from history record
    (SELECT h.budget_id FROM history h WHERE h.id = t.history_id),
    -- Fallback: get from item (works for active and archived without history_id)
    (SELECT i.budget_id FROM items i WHERE i.id = t.item_id)
  ) as budget_id,
  t.item_id,
  t.position,
  t.amount,
  t.date,
  t.description,
  t.source,
  t.hash,
  t.in_history,
  t.history_id,
  t.created_at
FROM transactions t;

-- ============================================================================
-- STEP 9: Verify migration integrity
-- ============================================================================

DO $$
DECLARE
  v_old_count BIGINT;
  v_new_count BIGINT;
  v_null_budget_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO v_old_count FROM transactions;
  SELECT COUNT(*) INTO v_new_count FROM transactions_partitioned;

  IF v_old_count != v_new_count THEN
    RAISE EXCEPTION 'Row count mismatch: old=%, new=%', v_old_count, v_new_count;
  END IF;

  SELECT COUNT(*) INTO v_null_budget_count
  FROM transactions_partitioned
  WHERE budget_id IS NULL;

  IF v_null_budget_count > 0 THEN
    RAISE EXCEPTION 'Found % transactions with NULL budget_id!', v_null_budget_count;
  END IF;

  RAISE NOTICE 'Migration verified: % rows, 0 NULL budget_ids', v_new_count;
END $$;

-- ============================================================================
-- STEP 10: Atomic table swap
-- ============================================================================

ALTER TABLE transactions RENAME TO transactions_old;
ALTER TABLE transactions_partitioned RENAME TO transactions;

-- ============================================================================
-- STEP 11: Add foreign key on active partition
-- ============================================================================

-- Note: Foreign keys can only be added to leaf partitions, not parent table
-- We add FK to active partition for item cascade deletes
-- Archived partition FKs are managed at application level (history cascade handles cleanup)
ALTER TABLE transactions_active
  ADD CONSTRAINT fk_tx_active_item FOREIGN KEY (item_id)
  REFERENCES items(id) ON DELETE CASCADE;

ALTER TABLE transactions_active
  ADD CONSTRAINT fk_tx_active_budget FOREIGN KEY (budget_id)
  REFERENCES budgets(id) ON DELETE CASCADE;

-- ============================================================================
-- STEP 12: Add comments
-- ============================================================================

COMMENT ON TABLE transactions IS
'Partitioned table for budget transactions. Level 1: in_history (hot/cold). Level 2: budget_id hash (128 sub-partitions for archived).';

COMMENT ON COLUMN transactions.budget_id IS
'Denormalized from items.budget_id. Required for hash partition pruning on archived queries.';

COMMENT ON TABLE transactions_active IS
'Active transactions (in_history = false). ~2% of data. No sub-partitioning for fast planner queries.';

COMMENT ON TABLE transactions_archived IS
'Archived transactions (in_history = true). ~98% of data. Hash sub-partitioned by budget_id into 128 partitions.';

-- ============================================================================
-- STEP 13: Create trigger to auto-populate budget_id on INSERT
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_trigger_transactions_set_budget_id()
RETURNS TRIGGER AS $$
BEGIN
  -- If budget_id not provided, resolve from item
  IF NEW.budget_id IS NULL THEN
    SELECT budget_id INTO NEW.budget_id
    FROM items
    WHERE id = NEW.item_id;

    IF NEW.budget_id IS NULL THEN
      RAISE EXCEPTION 'Cannot resolve budget_id for item_id %', NEW.item_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_transactions_set_budget_id
  BEFORE INSERT ON transactions
  FOR EACH ROW
  EXECUTE FUNCTION fn_trigger_transactions_set_budget_id();

-- ============================================================================
-- NOTES:
-- ============================================================================
--
-- Rollback (if needed within 48 hours):
--   BEGIN;
--     DROP TABLE transactions CASCADE;
--     ALTER TABLE transactions_old RENAME TO transactions;
--   COMMIT;
--
-- After 48 hours of successful operation:
--   DROP TABLE transactions_old;
--
-- Query changes required in repositories:
--   All archived transaction queries MUST include budget_id for partition pruning:
--
--   BEFORE (scans all 128 sub-partitions):
--     SELECT * FROM transactions WHERE history_id = ? AND in_history = true
--
--   AFTER (scans only 1 sub-partition):
--     SELECT * FROM transactions WHERE budget_id = ? AND history_id = ? AND in_history = true
--
-- See docs/implementation/transactions-partitioning.md for repository changes.
-- ============================================================================
