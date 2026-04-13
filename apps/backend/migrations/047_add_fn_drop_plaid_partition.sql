-- Migration 047: Add fn_drop_plaid_partition for safe partition cleanup
--
-- Why: The partition management job needs to drop expired partitions.
-- Using sql.unsafe() with interpolated names triggers the SQL injection scanner.
-- This function uses format(%I) for safe identifier quoting and validates
-- the partition name matches the expected pattern before dropping.

CREATE OR REPLACE FUNCTION fn_drop_plaid_partition(partition_name TEXT)
RETURNS VOID AS $$
BEGIN
  IF partition_name !~ '^plaid_synced_transactions_\d{4}_\d{2}$' THEN
    RAISE EXCEPTION 'Invalid partition name: %', partition_name;
  END IF;

  EXECUTE format('DROP TABLE IF EXISTS %I', partition_name);
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_drop_plaid_partition(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_drop_plaid_partition(TEXT) TO db_app;
