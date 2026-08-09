-- Migration 127: receipt sync rules + build cache (receipt-based budgeting v2,
-- slice S3; decision E8).
--
-- E8 makes sync cost proportional to NEW information: only merchants/products
-- no existing rule covers reach the AI (the "residue"), and every AI or user
-- decision writes a durable rule so the same question is never paid for twice.
--
-- Two tables:
--
-- 1. receipt_sync_rules - the durable routing verdicts.
--    kind 'M' (merchant): flow_id set = "receipts from this merchant belong to
--      that flow"; flow_id NULL = "do not budget this merchant as a whole"
--      (a one-off, or a mixed basket whose products route individually).
--    kind 'P' (product): SKIP verdicts ONLY (flow_id NULL, enforced by CHECK).
--      A product ROUTING verdict lives in product_budget_mappings (migration
--      093), the canonical product->flow store that posting and forecasting
--      already read - the CHECK makes it impossible for a product routing rule
--      to exist in two places.
--    source 'M' (user decision) beats 'A' (accepted AI placement): the
--    repository's AI upsert refuses to overwrite a user rule (write-time
--    precedence), while a user upsert always wins.
--    Keys: merchants by their normalized merchant string (no taxonomy;
--    taxonomy_version pinned 0 by CHECK), products by product_canonical within
--    a taxonomy_version, exactly like product_budget_mappings.
--    flow_id is ON DELETE CASCADE (the 093 "unmap on Flow delete" behavior):
--    deleting the target flow deletes the rule, so the merchant re-enters the
--    residue and gets re-asked.
--
-- 2. receipt_sync_build_cache - the residue-set result cache. The sync job
--    hashes the COMPLETE build input (user chart + existing flows + residue
--    evidence, canonical JSON, sha256) and stores the validated AI result
--    under that hash, so a repeat sync with nothing new makes no AI call and
--    costs 0 credits. Rows are immutable (no UPDATE for db_app; a same-hash
--    re-insert is ON CONFLICT DO NOTHING) and pruned to the newest few per
--    budget by the repository. Cached results reference chart/flow ids by
--    value inside the jsonb, so consumers re-validate against the live chart
--    at apply time; a stale row is a cache miss, never a wrong build.
--
-- Conventions match 093_product_budget_mappings.sql: gen_random_uuid(),
-- budget_id FK ON DELETE CASCADE, OWNER TO db_owner + GRANT to db_app,
-- idempotent DDL, shared updated_at trigger (fn_trigger_update_updated_at).

CREATE TABLE IF NOT EXISTS receipt_sync_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    kind char(1) NOT NULL CHECK (kind IN ('M', 'P')),        -- merchant | product
    rule_key text NOT NULL,                                  -- merchant_normalized or product_canonical
    taxonomy_version smallint DEFAULT 0 NOT NULL,            -- products: taxonomy that produced the key; merchants: 0
    flow_id uuid REFERENCES flows(id) ON DELETE CASCADE,     -- NULL = skip ("do not budget")
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    source char(1) DEFAULT 'M' NOT NULL CHECK (source IN ('M', 'A')),  -- 'M' user | 'A' ai-accepted
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    -- Product ROUTING rules belong to product_budget_mappings; only skips here.
    CONSTRAINT receipt_sync_rules_product_skip_only CHECK (kind = 'M' OR flow_id IS NULL),
    -- Merchant keys are taxonomy-free; pin 0 so the unique key stays one-per-merchant.
    CONSTRAINT receipt_sync_rules_merchant_no_taxonomy CHECK (kind = 'P' OR taxonomy_version = 0),
    UNIQUE (budget_id, kind, rule_key, taxonomy_version)     -- one verdict per key per budget
);

-- The unique constraint already indexes the residue-coverage lookup
-- (budget_id, kind, rule_key, taxonomy_version). flow_id gets an index for the
-- ON DELETE CASCADE and any reassign-on-flow-delete path.
CREATE INDEX IF NOT EXISTS idx_receipt_sync_rules_flow
  ON receipt_sync_rules (flow_id);

DROP TRIGGER IF EXISTS update_receipt_sync_rules_updated_at ON receipt_sync_rules;
CREATE TRIGGER update_receipt_sync_rules_updated_at BEFORE UPDATE ON receipt_sync_rules
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

ALTER TABLE receipt_sync_rules OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_sync_rules TO db_app;

CREATE TABLE IF NOT EXISTS receipt_sync_build_cache (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    residue_hash char(64) NOT NULL,                          -- sha256 hex of the canonical build input
    model text NOT NULL,                                     -- provenance: which model produced the result
    result jsonb NOT NULL,                                   -- the VALIDATED build (resolved ids by value)
    created_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    UNIQUE (budget_id, residue_hash)                         -- one result per residue set per budget
);

ALTER TABLE receipt_sync_build_cache OWNER TO db_owner;
-- Immutable cache rows: SELECT/INSERT/DELETE only, no UPDATE at runtime.
GRANT SELECT, INSERT, DELETE ON receipt_sync_build_cache TO db_app;
