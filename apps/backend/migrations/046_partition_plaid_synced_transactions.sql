-- Migration 046: Partition plaid_synced_transactions by month (date column)
--
-- Why: At scale (5M users, ~10M accounts), this table grows to billions of rows.
-- Monthly partitioning enables O(1) TTL cleanup via DROP TABLE instead of row-by-row DELETE.
--
-- Strategy: rename-swap
-- 1. Rename existing table -> _old
-- 2. Create new partitioned table with same name
-- 3. Create initial partitions (12 months back + current + 3 forward)
-- 4. Create DEFAULT partition as safety net
-- 5. Create helper function for idempotent partition creation
-- 6. Migrate data from _old -> new
-- 7. Drop _old table
--
-- PG constraint: PRIMARY KEY and UNIQUE must include the partition key (date).
-- PK changes from (id) to (id, date).
-- UNIQUE changes from (plaid_account_id, plaid_transaction_id) to (plaid_account_id, plaid_transaction_id, date).
--
-- Idempotent: If the partitioned table already exists, the migration skips.

DO $$
BEGIN
  -- Only run if the table is NOT already partitioned
  IF EXISTS (
    SELECT 1 FROM pg_class WHERE relname = 'plaid_synced_transactions' AND relkind = 'r'
  ) THEN
    -- Table exists as a regular table — proceed with migration

    -- Step 1: Rename old table and its constraint
    ALTER TABLE plaid_synced_transactions RENAME TO plaid_synced_transactions_old;
    IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'unique_plaid_transaction') THEN
      ALTER TABLE plaid_synced_transactions_old
        RENAME CONSTRAINT unique_plaid_transaction TO unique_plaid_transaction_old;
    END IF;

    -- Drop old indexes
    DROP INDEX IF EXISTS idx_plaid_synced_tx_account_date;
    DROP INDEX IF EXISTS idx_plaid_synced_tx_transaction_id;
    DROP INDEX IF EXISTS idx_plaid_synced_tx_account_id;
    DROP INDEX IF EXISTS idx_plaid_synced_tx_date;
    DROP INDEX IF EXISTS idx_plaid_synced_tx_account;
    DROP INDEX IF EXISTS idx_plaid_synced_tx_id;

    -- Step 2: Create new partitioned table
    CREATE TABLE plaid_synced_transactions (
      id UUID NOT NULL DEFAULT uuid_generate_v4(),
      plaid_account_id UUID NOT NULL REFERENCES plaid_accounts(id) ON DELETE CASCADE,
      plaid_transaction_id VARCHAR(255) NOT NULL,
      date DATE NOT NULL,
      description TEXT NOT NULL,
      amount INTEGER NOT NULL,
      hash TEXT NOT NULL,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (id, date),
      CONSTRAINT unique_plaid_transaction UNIQUE (plaid_account_id, plaid_transaction_id, date)
    ) PARTITION BY RANGE (date);

    ALTER TABLE plaid_synced_transactions OWNER TO db_owner;
    GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_synced_transactions TO db_app;

    -- Step 3: Create partitions (12 months back + current + 3 forward)
    DECLARE
      start_d DATE;
      end_d DATE;
      pname TEXT;
      i INTEGER;
    BEGIN
      FOR i IN -12..3 LOOP
        start_d := date_trunc('month', CURRENT_DATE + (i || ' months')::interval)::date;
        end_d := (start_d + interval '1 month')::date;
        pname := 'plaid_synced_transactions_' || to_char(start_d, 'YYYY_MM');

        EXECUTE format(
          'CREATE TABLE IF NOT EXISTS %I PARTITION OF plaid_synced_transactions
           FOR VALUES FROM (%L) TO (%L)',
          pname, start_d, end_d
        );
        EXECUTE format('ALTER TABLE %I OWNER TO db_owner', pname);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO db_app', pname);
      END LOOP;
    END;

    -- Step 4: DEFAULT partition
    CREATE TABLE IF NOT EXISTS plaid_synced_transactions_default
      PARTITION OF plaid_synced_transactions DEFAULT;
    ALTER TABLE plaid_synced_transactions_default OWNER TO db_owner;
    GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_synced_transactions_default TO db_app;

    -- Step 5: Recreate indexes
    CREATE INDEX idx_plaid_synced_tx_account_date
      ON plaid_synced_transactions(plaid_account_id, date DESC);
    CREATE INDEX idx_plaid_synced_tx_transaction_id
      ON plaid_synced_transactions(plaid_transaction_id);

    -- Step 6: Migrate data
    INSERT INTO plaid_synced_transactions (id, plaid_account_id, plaid_transaction_id, date, description, amount, hash, synced_at)
    SELECT id, plaid_account_id, plaid_transaction_id, date, description, amount, hash, synced_at
    FROM plaid_synced_transactions_old;

    -- Step 7: Drop old table
    DROP TABLE IF EXISTS plaid_synced_transactions_old CASCADE;

    RAISE NOTICE 'Migration 046: Partitioned plaid_synced_transactions table';

  ELSIF EXISTS (
    SELECT 1 FROM pg_class WHERE relname = 'plaid_synced_transactions' AND relkind = 'p'
  ) THEN
    -- Already partitioned — skip
    RAISE NOTICE 'Migration 046: plaid_synced_transactions already partitioned, skipping';

  ELSE
    -- Table doesn't exist at all — create it fresh as partitioned
    CREATE TABLE plaid_synced_transactions (
      id UUID NOT NULL DEFAULT uuid_generate_v4(),
      plaid_account_id UUID NOT NULL REFERENCES plaid_accounts(id) ON DELETE CASCADE,
      plaid_transaction_id VARCHAR(255) NOT NULL,
      date DATE NOT NULL,
      description TEXT NOT NULL,
      amount INTEGER NOT NULL,
      hash TEXT NOT NULL,
      synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (id, date),
      CONSTRAINT unique_plaid_transaction UNIQUE (plaid_account_id, plaid_transaction_id, date)
    ) PARTITION BY RANGE (date);

    ALTER TABLE plaid_synced_transactions OWNER TO db_owner;
    GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_synced_transactions TO db_app;

    -- Create DEFAULT partition
    CREATE TABLE IF NOT EXISTS plaid_synced_transactions_default
      PARTITION OF plaid_synced_transactions DEFAULT;
    ALTER TABLE plaid_synced_transactions_default OWNER TO db_owner;
    GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_synced_transactions_default TO db_app;

    -- Create indexes
    CREATE INDEX idx_plaid_synced_tx_account_date
      ON plaid_synced_transactions(plaid_account_id, date DESC);
    CREATE INDEX idx_plaid_synced_tx_transaction_id
      ON plaid_synced_transactions(plaid_transaction_id);

    RAISE NOTICE 'Migration 046: Created partitioned plaid_synced_transactions from scratch';
  END IF;
END $$;

-- Helper function for idempotent partition creation (used by cron job)
-- Outside the DO block so it persists as a named function
CREATE OR REPLACE FUNCTION fn_create_plaid_partition(target_date DATE)
RETURNS TEXT AS $$
DECLARE
  start_date DATE := date_trunc('month', target_date)::date;
  end_date DATE := (start_date + interval '1 month')::date;
  partition_name TEXT := 'plaid_synced_transactions_' || to_char(start_date, 'YYYY_MM');
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class WHERE relname = partition_name) THEN
    RETURN NULL;
  END IF;

  EXECUTE format(
    'CREATE TABLE %I PARTITION OF plaid_synced_transactions
     FOR VALUES FROM (%L) TO (%L)',
    partition_name, start_date, end_date
  );

  EXECUTE format('ALTER TABLE %I OWNER TO db_owner', partition_name);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO db_app', partition_name);

  RETURN partition_name;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_create_plaid_partition(DATE) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_create_plaid_partition(DATE) TO db_app;
