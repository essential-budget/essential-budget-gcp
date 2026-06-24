-- Migration 074: Receipt capture feature - core tables.
--
-- Receipt plan 1 (docs/plans/2026-06-12-receipt-plan-1-feature.md) section 5.
-- Three budget-scoped tables, extension-only (core budget tables untouched):
--
-- 1. receipts: one row per captured receipt image. The row exists BEFORE the
--    AI parse runs (D8: persist first, parse second) so parsed fields stay
--    null until parse_status = 'C'. Attachment to a budget event is the
--    nullable pair (schedule_id, "position"); history_id is stamped when the
--    event resolves (sch/pos retained for undo). No FK to schedules or
--    history, matching history.schedule_id; lifecycle hooks in the receipt
--    repository manage detachment.
--
-- 2. receipt_line_items: one row per printed line (D7: dedicated table, not
--    jsonb). budget_id is denormalized so RLS checks never need a join.
--
-- 3. merchant_aliases: learned (printed merchant -> bank descriptor) pairs,
--    written only from user-confirmed settlement reconciliations (7.7) and
--    consulted by reconciliation detection and suggestion stage 1 (7.3).
--
-- Deviation from the plan's draft SQL, following repo conventions instead:
-- gen_random_uuid() (not uuid_generate_v4) and budget_id FKs with
-- ON DELETE CASCADE (the budget-delete path relies on cascade like every
-- other budget-scoped table; image cleanup is handled by the repository
-- hook before the delete).

CREATE TABLE IF NOT EXISTS receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    -- Attachment: nullable; unattached is a first-class state.
    schedule_id uuid,
    "position" integer,
    history_id uuid,                  -- stamped at resolve; sch/pos retained for undo
    -- Financial effect (D5)
    attach_mode character(1),         -- 'A' annotation | 'R' recorded as transaction
    matched_transaction_hash character varying(16),  -- 'R': hash of the generated transaction; 'A': hash of the matched bank transaction (analytics join + dedup)
    paid_from_account_id uuid,        -- optional user-set 'Paid from' (None default); scopes suggestions; never overrides the attached event's account
    dismissed_reconciliation_hashes character varying(16)[] DEFAULT '{}' NOT NULL,  -- 7.7: bank-tx hashes the user confirmed are NOT this purchase
    -- Pipeline state (D8): row exists before parsing; parsed fields stay null until parse completes
    parse_status character(1) DEFAULT 'P' NOT NULL,  -- 'P' pending | 'C' complete | 'F' failed
    parse_error text,
    -- Parsed payload (nullable until parse_status = 'C')
    merchant_raw text,                -- as printed on the receipt
    merchant_normalized text,         -- via normalizeMerchantString, for matching
    store_address_raw text,           -- D11: printed store address as OCR'd
    store_city text,                  -- normalized by the parser
    store_state text,
    store_postal character varying(12),
    store_country character(2),
    receipt_date date,
    subtotal_amount integer,          -- cents, unsigned per app convention
    tax_amount integer,
    tip_amount integer,               -- printed tip (restaurants); reconciliation includes it
    total_amount integer,
    currency character(3) DEFAULT 'USD' NOT NULL,
    -- Capture/quality metadata (analytics, plan section 8)
    image_path text,                  -- Firebase Storage object path
    thumbnail_path text,              -- generated at upload; list views never load full images
    image_phash character varying(16),  -- perceptual hash: pre-parse duplicate check, before any AI spend
    image_sha256 character varying(64),  -- exact file hash: bulk-backfill dedup pre-check (plan 3)
    line_item_count integer DEFAULT 0 NOT NULL,  -- denormalized for the zero-join list (item-count chip)
    parse_model text,                 -- model id + version used; parse-quality telemetry across model upgrades
    parse_confidence numeric(3,2),    -- overall 0..1 from the parser
    user_corrected boolean DEFAULT false NOT NULL,
    fingerprint character varying(32),  -- hash(merchant_normalized, receipt_date, total); post-parse duplicate warning
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT receipts_attachment_pair CHECK ((schedule_id IS NULL) = ("position" IS NULL)),
    CONSTRAINT receipts_attach_mode_check CHECK (attach_mode IN ('A', 'R') OR attach_mode IS NULL),
    CONSTRAINT receipts_parse_status_check CHECK (parse_status IN ('P', 'C', 'F')),
    CONSTRAINT receipts_parsed_fields_check CHECK (parse_status <> 'C' OR (receipt_date IS NOT NULL AND total_amount IS NOT NULL AND fingerprint IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS receipt_line_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    receipt_id uuid NOT NULL REFERENCES receipts(id) ON DELETE CASCADE,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,  -- denormalized for RLS without a join
    line_no integer NOT NULL,
    raw_text text NOT NULL,           -- exactly as printed, e.g. 'GV 2% MLK GAL'
    name_normalized text,             -- e.g. 'Great Value 2% Milk'
    brand text,                       -- parsed brand when printed; substitution signal for shopping lists
    product_canonical text,           -- e.g. 'milk' (cross-merchant analytics key)
    quantity numeric(10,3),
    unit text,                        -- 'gal', 'lb', 'ea', null when unknown
    unit_price integer,               -- cents
    total_price integer NOT NULL,     -- cents
    is_discount boolean DEFAULT false NOT NULL,
    category_hint text,               -- parser's guess, advisory only
    is_taxable boolean,               -- D12: printed taxability code ('T'/'F'); null when not printed
    is_tax_deductible boolean DEFAULT false NOT NULL,  -- D12: user-set; private, never shared
    taxonomy_version smallint DEFAULT 1 NOT NULL,  -- D9: which canonical taxonomy produced product_canonical
    search_vector tsvector GENERATED ALWAYS AS
      (to_tsvector('english'::regconfig, coalesce(raw_text, '') || ' ' || coalesce(name_normalized, ''))) STORED,
    created_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS merchant_aliases (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
    receipt_merchant text NOT NULL,    -- normalized printed merchant ('WALMART')
    bank_descriptor text NOT NULL,     -- normalized descriptor it settled as ('WAL-MART #2392')
    confirmed_count integer DEFAULT 1 NOT NULL,
    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT merchant_aliases_unique UNIQUE (budget_id, receipt_merchant, bank_descriptor)
);

-- Indexes (plan section 5)
CREATE INDEX IF NOT EXISTS idx_receipts_budget_date
  ON receipts (budget_id, receipt_date DESC);            -- chronological tab
CREATE INDEX IF NOT EXISTS idx_receipts_attachment
  ON receipts (schedule_id, "position")
  WHERE schedule_id IS NOT NULL;                          -- per-event lookups + lifecycle detach
CREATE INDEX IF NOT EXISTS idx_receipts_history
  ON receipts (history_id)
  WHERE history_id IS NOT NULL;                           -- undo-resolve unstamp
CREATE INDEX IF NOT EXISTS idx_receipts_fingerprint
  ON receipts (budget_id, fingerprint);                   -- post-parse duplicate warning
CREATE INDEX IF NOT EXISTS idx_receipts_phash
  ON receipts (budget_id, image_phash);                   -- pre-parse duplicate detection
CREATE INDEX IF NOT EXISTS idx_receipts_sha
  ON receipts (budget_id, image_sha256);                  -- exact-file dedup pre-check (plan 3)
CREATE INDEX IF NOT EXISTS idx_receipt_line_items_receipt
  ON receipt_line_items (receipt_id);
CREATE INDEX IF NOT EXISTS idx_receipt_line_items_product
  ON receipt_line_items (budget_id, product_canonical);   -- insights
CREATE INDEX IF NOT EXISTS idx_receipt_line_items_search
  ON receipt_line_items USING GIN (search_vector);        -- receipt search (mirrors history.search_vector)
CREATE INDEX IF NOT EXISTS idx_merchant_aliases_budget
  ON merchant_aliases (budget_id, receipt_merchant);

-- updated_at maintenance (shared trigger function from 001)
DROP TRIGGER IF EXISTS update_receipts_updated_at ON receipts;
CREATE TRIGGER update_receipts_updated_at BEFORE UPDATE ON receipts
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();
DROP TRIGGER IF EXISTS update_merchant_aliases_updated_at ON merchant_aliases;
CREATE TRIGGER update_merchant_aliases_updated_at BEFORE UPDATE ON merchant_aliases
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Ownership and runtime permissions
ALTER TABLE receipts OWNER TO db_owner;
ALTER TABLE receipt_line_items OWNER TO db_owner;
ALTER TABLE merchant_aliases OWNER TO db_owner;

GRANT SELECT, INSERT, UPDATE, DELETE ON receipts TO db_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_line_items TO db_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON merchant_aliases TO db_app;
