-- 077: Durable receipt scan-usage ledger (receipt plan 1 follow-up).
--
-- Quota consumption was derived from the receipts table, so deleting a
-- receipt refunded its allowance: scan 10, delete 10, scan 10 more made
-- the free "lifetime" allowance meaningless while the AI spend was
-- already incurred. Like ai_usage, consumption must be recorded durably:
-- this ledger mirrors each receipt's parse status (P reserves, C
-- consumes, F releases - unchanged semantics) but its rows survive
-- receipt deletion (receipt_id is severed with SET NULL).
--
-- Maintained by triggers on receipts so EVERY status-changing path
-- (create, complete, fail, retry, reaper) is covered without each code
-- path having to remember the ledger. Backup restore is excluded by
-- design: restored receipts have created_by_user_id NULL and never
-- touched quota.

CREATE TABLE IF NOT EXISTS receipt_scan_usage (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receipt_id uuid REFERENCES receipts(id) ON DELETE SET NULL,
    status char(1) DEFAULT 'P' NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT receipt_scan_usage_status_check CHECK (status IN ('P', 'C', 'F'))
);

ALTER TABLE receipt_scan_usage OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_scan_usage TO db_app;

-- One ledger row per live receipt (severed rows may repeat NULL)
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipt_scan_usage_receipt
    ON receipt_scan_usage (receipt_id) WHERE receipt_id IS NOT NULL;
-- Quota counting path: by scanner, consuming statuses, optional window
CREATE INDEX IF NOT EXISTS idx_receipt_scan_usage_user
    ON receipt_scan_usage (user_id, status, created_at);

CREATE OR REPLACE FUNCTION fn_receipt_scan_usage_record() RETURNS trigger AS $$
BEGIN
    IF NEW.created_by_user_id IS NOT NULL THEN
        INSERT INTO receipt_scan_usage (user_id, receipt_id, status, created_at)
        VALUES (NEW.created_by_user_id, NEW.id, NEW.parse_status, NEW.created_at)
        ON CONFLICT (receipt_id) WHERE receipt_id IS NOT NULL DO NOTHING;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION fn_receipt_scan_usage_sync() RETURNS trigger AS $$
BEGIN
    UPDATE receipt_scan_usage
    SET status = NEW.parse_status, updated_at = now()
    WHERE receipt_id = NEW.id;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_receipt_scan_usage_record() OWNER TO db_owner;
ALTER FUNCTION fn_receipt_scan_usage_sync() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_receipt_scan_usage_record() TO db_app;
GRANT EXECUTE ON FUNCTION fn_receipt_scan_usage_sync() TO db_app;

DROP TRIGGER IF EXISTS trg_receipt_scan_usage_record ON receipts;
CREATE TRIGGER trg_receipt_scan_usage_record
    AFTER INSERT ON receipts
    FOR EACH ROW EXECUTE FUNCTION fn_receipt_scan_usage_record();

DROP TRIGGER IF EXISTS trg_receipt_scan_usage_sync ON receipts;
CREATE TRIGGER trg_receipt_scan_usage_sync
    AFTER UPDATE OF parse_status ON receipts
    FOR EACH ROW
    WHEN (OLD.parse_status IS DISTINCT FROM NEW.parse_status)
    EXECUTE FUNCTION fn_receipt_scan_usage_sync();

-- Backfill: existing receipts seed the ledger at their current status
INSERT INTO receipt_scan_usage (user_id, receipt_id, status, created_at)
SELECT created_by_user_id, id, parse_status, created_at
FROM receipts
WHERE created_by_user_id IS NOT NULL
ON CONFLICT (receipt_id) WHERE receipt_id IS NOT NULL DO NOTHING;
