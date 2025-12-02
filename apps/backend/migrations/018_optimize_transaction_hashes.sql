-- ============================================================================
-- OPTIMIZE TRANSACTION HASHES
-- ============================================================================
-- This migration optimizes the transaction hash system:
-- 1. Truncates hashes from 64 to 16 characters (saves ~48 tokens per transaction in AI prompts)
-- 2. Adds automatic 90-day cleanup function for transaction_hashes table
--
-- Why 16 characters is safe:
-- - 16 hex chars = 64 bits of entropy
-- - Collision probability with 10K transactions: ~0.000003%
-- - Sufficient for deduplication (not cryptographic security)

-- ============================================================================
-- STEP 1: Save and drop v_items view (depends on transaction_hashes.hash)
-- ============================================================================

-- Save the view definition
CREATE TEMP TABLE temp_v_items_def AS
SELECT pg_get_viewdef('v_items', true) AS view_def;

-- Drop the view
DROP VIEW IF EXISTS v_items;

-- ============================================================================
-- STEP 2: Truncate existing hashes to 16 characters
-- ============================================================================

-- Truncate hashes in transaction_hashes table
UPDATE transaction_hashes
SET hash = LEFT(hash, 16)
WHERE LENGTH(hash) > 16;

-- Truncate hashes in transactions table (partitioned - updates propagate to partitions)
UPDATE transactions
SET hash = LEFT(hash, 16)
WHERE hash IS NOT NULL AND LENGTH(hash) > 16;

-- Truncate transaction_hash in history table (partitioned - updates propagate to partitions)
-- Note: history.transaction_hash is TEXT type, not VARCHAR(64)
UPDATE history
SET transaction_hash = LEFT(transaction_hash, 16)
WHERE transaction_hash IS NOT NULL AND LENGTH(transaction_hash) > 16;

-- ============================================================================
-- STEP 3: Alter column types to VARCHAR(16)
-- ============================================================================

-- transaction_hashes table
ALTER TABLE transaction_hashes
ALTER COLUMN hash TYPE VARCHAR(16);

-- transactions table (partitioned) - alters parent and all partitions
ALTER TABLE transactions
ALTER COLUMN hash TYPE VARCHAR(16);

-- history.transaction_hash is TEXT and stores other data besides hashes,
-- so we don't alter its type - just truncate the hash values above

-- ============================================================================
-- STEP 4: Recreate v_items view
-- ============================================================================

CREATE OR REPLACE VIEW v_items AS
SELECT id,
    budget_id AS bgt,
    name AS nm,
    description AS des,
    account_id AS act,
    category_id AS cat,
    auto_pay AS auto,
    sort_order AS sort,
    bank_description AS bnk,
    track_actuals AS trk,
    ( SELECT array_agg(item_deleted_positions."position" ORDER BY item_deleted_positions."position") AS array_agg
           FROM item_deleted_positions
          WHERE item_deleted_positions.item_id = i.id) AS del,
    ( SELECT array_agg(item_resolved_positions."position" ORDER BY item_resolved_positions."position") AS array_agg
           FROM item_resolved_positions
          WHERE item_resolved_positions.item_id = i.id) AS res,
    ( SELECT json_agg(json_build_object('h', th.hash, 'd', th.processed_date) ORDER BY th.processed_date DESC) AS json_agg
           FROM transaction_hashes th
          WHERE th.item_id = i.id) AS "txHsh",
    ( SELECT json_agg(json_build_object('amt', s.amount, 'rep', s.is_repeating, 'weekly', s.is_weekly, 'evy', s.interval_every, 'on', s.one_time_date, 'dts', ( SELECT array_agg(schedule_monthly_dates.day_of_month ORDER BY schedule_monthly_dates.day_of_month) AS array_agg
                   FROM schedule_monthly_dates
                  WHERE schedule_monthly_dates.schedule_id = s.id), 'beg', s.start_date, 'hasEnd', s.has_end, 'end', s.end_date, 'dys', ( SELECT array_agg(schedule_weekdays.day_of_week ORDER BY schedule_weekdays.day_of_week) AS array_agg
                   FROM schedule_weekdays
                  WHERE schedule_weekdays.schedule_id = s.id))) AS json_agg
           FROM schedules s
          WHERE s.item_id = i.id) AS sch
   FROM items i;

-- Drop the temp table
DROP TABLE temp_v_items_def;

-- ============================================================================
-- STEP 5: Update column comments
-- ============================================================================

COMMENT ON COLUMN transaction_hashes.hash IS
  'Truncated SHA-256 hash (first 16 hex chars = 64 bits). Sufficient for deduplication.';

COMMENT ON COLUMN transactions.hash IS
  'Truncated SHA-256 hash (16 hex chars) of original raw CSV line for bank-reconciled transactions. NULL for manual transactions.';

COMMENT ON COLUMN history.transaction_hash IS
  'Truncated SHA-256 hash (16 hex chars) of the transaction that resolved this event. NULL for manual transactions.';

-- ============================================================================
-- STEP 6: Create cleanup function
-- ============================================================================
-- Follows the pattern of fn_cleanup_old_frontend_errors

CREATE OR REPLACE FUNCTION fn_cleanup_old_transaction_hashes(retention_days INTEGER DEFAULT 90)
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM transaction_hashes
  WHERE processed_date < CURRENT_DATE - retention_days;

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION fn_cleanup_old_transaction_hashes(INTEGER) IS
  'Deletes transaction hashes older than retention_days (default 90). Returns count of deleted rows. Called by scheduled cleanup job.';
