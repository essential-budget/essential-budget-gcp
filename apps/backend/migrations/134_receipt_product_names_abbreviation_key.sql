-- Migration 134: a SECOND key for the per-budget name memory - the merchant
-- plus the abbreviation the register printed (receipt identity plan, I.1;
-- decisions I1, I2, I3, I4, I5, I7).
--
-- WHY: migration 133 keyed `receipt_product_names` on the printed product code,
-- and one sampled chain in six prints one. At Publix, Sprouts, The Fresh
-- Market, Target and AutoZone the user corrects a product name, the correction
-- is recorded against nothing, and the next receipt from that store comes back
-- wrong in exactly the same way. The abbreviation itself is the missing key:
-- `GW ORG LS BLK BNS` is not a barcode, but Publix prints it identically on
-- every receipt. It is not a code, but it IS stable per merchant, which is all
-- a memory needs.
--
-- TWO KEYS, ONE TABLE, CODE WINS (I1). A row may carry the code key, the
-- (merchant, abbreviation) key, or both; a line with a printed code resolves on
-- the code, because the code is the stronger identity. The two are never merged
-- into one synthetic key: they answer different questions and a merge would
-- make a code collision indistinguishable from an abbreviation collision.
--
-- MERCHANT-SCOPED, DELIBERATELY (I7, D-075). Three sampled chains print three
-- incompatible code formats and three print none, so there is no cross-merchant
-- join to build. An abbreviation means something only at the register that
-- printed it, so the merchant is part of the key rather than a filter over it.
--
-- STILL PER BUDGET (D2/I3) AND STILL NAME ONLY (D3/I4). Both keys are scoped by
-- budget_id and every read and write keeps the atomic budget_access check, so
-- nothing here travels between budgets or into the shared community price
-- dataset. No column is added for `product_canonical`, `quantity` or `unit` on
-- either key: those three are what the community rollups aggregate on, and the
-- absence of a column is what stops a private correction from re-entering
-- shared data through the next scan.
--
-- `abbreviation` holds exactly what
-- `packages/shared/src/utils/receiptLineAbbreviation.ts` produces from the
-- line's printed text: upper-cased, whitespace collapsed, with everything the
-- register worked out AT THE TILL cut away - the count column, the rate or
-- multi-buy offer written against `@`, the money columns, and the tax marks
-- trailing them. What is left is what the store printed about the PRODUCT,
-- including its package size, so the same product keys the same whether one was
-- bought or three and whether or not the price has changed since. It is never
-- the model's `name` (that is the thing being corrected) and never free text
-- from a client. `merchant_normalized` holds what `normalizeMerchantString`
-- already stores on `receipts.merchant_normalized`, so one receipt's merchant is
-- spelled one way everywhere.
--
-- A MERCHANT WITH NO NAME GETS NO KEY (I5). A receipt whose merchant did not
-- parse writes no abbreviation key at all; it still uses the code key if it has
-- one. An empty or null merchant sharing one namespace would collapse every
-- store into a single set of abbreviations, so the CHECK below rejects that
-- shape rather than trusting callers to remember it.

ALTER TABLE receipt_product_names
  ADD COLUMN IF NOT EXISTS merchant_normalized text,
  ADD COLUMN IF NOT EXISTS abbreviation text;

-- A row keyed only on the abbreviation has no code, so the code stops being
-- mandatory. The pair of CHECKs below is what keeps "nullable" from meaning
-- "keyless".
ALTER TABLE receipt_product_names ALTER COLUMN upc DROP NOT NULL;

COMMENT ON COLUMN receipt_product_names.merchant_normalized IS
  'Normalized printed merchant (receipts.merchant_normalized), the scope of the abbreviation key. NULL when the receipt named no merchant, in which case no abbreviation key exists (I5).';
COMMENT ON COLUMN receipt_product_names.abbreviation IS
  'The line abbreviation as normalized by packages/shared receiptLineAbbreviation.ts; NULL when the line prints nothing usable as a key.';
COMMENT ON COLUMN receipt_product_names.upc IS
  'Printed product code (migration 132 contract); NULL when the line prints none, which is the case at five of six sampled chains.';

-- The second key. NULLs compare as distinct in a UNIQUE index, so every
-- code-only row (abbreviation NULL) coexists here, exactly as every
-- abbreviation-only row (upc NULL) coexists under the original constraint.
-- The constraint is also the lookup index: reads are
-- (budget_id, merchant_normalized, abbreviation = ANY(...)) for one receipt.
ALTER TABLE receipt_product_names
  DROP CONSTRAINT IF EXISTS receipt_product_names_abbrev_unique;
ALTER TABLE receipt_product_names
  ADD CONSTRAINT receipt_product_names_abbrev_unique
  UNIQUE (budget_id, merchant_normalized, abbreviation);

-- Key shape. An empty string is not a key: it would match every line whose
-- abbreviation normalized away, and an empty merchant would put every store in
-- one namespace (I5). Merchant and abbreviation are both-or-neither, because
-- half of a two-part key cannot look anything up.
ALTER TABLE receipt_product_names
  DROP CONSTRAINT IF EXISTS receipt_product_names_key_shape;
ALTER TABLE receipt_product_names
  ADD CONSTRAINT receipt_product_names_key_shape
  CHECK (
    upc IS DISTINCT FROM ''
    AND merchant_normalized IS DISTINCT FROM ''
    AND abbreviation IS DISTINCT FROM ''
    AND (merchant_normalized IS NULL) = (abbreviation IS NULL)
  );

-- At least one usable key. A row with neither is a name remembered for nothing:
-- it can never be read back, and it would silently absorb a correction the user
-- expects to see again.
ALTER TABLE receipt_product_names
  DROP CONSTRAINT IF EXISTS receipt_product_names_has_key;
ALTER TABLE receipt_product_names
  ADD CONSTRAINT receipt_product_names_has_key
  CHECK (upc IS NOT NULL OR abbreviation IS NOT NULL);

COMMENT ON TABLE receipt_product_names IS
  'Per-budget display name for a product, keyed on the printed product code and/or on (merchant, printed abbreviation). Name only: never product_canonical, quantity or unit (D3), and never shared between budgets (D2).';

-- ADD COLUMN inherits table ownership and grants; re-asserted (idempotent) so
-- this migration is self-describing.
ALTER TABLE receipt_product_names OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_product_names TO db_app;
