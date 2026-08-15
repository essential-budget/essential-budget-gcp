-- Migration 136: the product record - what a trade item IS, keyed on the
-- barcode printed on the package (barcode identity milestone, slice A.2;
-- requirement R1, decisions B1, B2, B4, B5, B6).
--
-- WHY A SECOND TABLE RATHER THAN MORE COLUMNS ON `receipt_product_names`.
-- That table answers one question - what does this person, or this budget, CALL
-- the thing on this line - and migrations 133 and 134 say in their own comments
-- that it deliberately holds a display NAME and nothing else, so a private
-- correction cannot re-enter shared community data through a column that does
-- not exist. This table answers a different question: what IS trade item
-- 040822346130, independent of any receipt, any store's abbreviation and any
-- purchase. Keeping them apart keeps that guarantee intact and keeps each key
-- meaning one thing: `receipt_product_names` is keyed on what a REGISTER
-- printed (a code, or a merchant plus an abbreviation), and this table on what
-- a DECODER read off the package.
--
-- THE KEY IS A GTIN, NOT A PRINTED CODE (B1). `receipt_product_names.upc` and
-- `receipt_line_items.upc` hold a code exactly as PRINTED, which at five of six
-- sampled chains is nothing at all and elsewhere may be a 4- or 5-digit produce
-- PLU. This column is narrower on purpose: it is the retail GTIN a barcode
-- decoder read and check-digit-validated. A PLU is a store's produce lookup,
-- not a trade item, and has no package to photograph. The column is named
-- `gtin` rather than `upc` so the two can never be confused at a call site or
-- in a join.
--
-- AND IT IS STORED IN ONE FORM: 14 DIGITS, RIGHT-ALIGNED. GTIN-12, GTIN-13 and
-- GTIN-14 are three REPRESENTATIONS of one identifier, not three identifiers:
-- the UPC-A `040822346130` on a can of hummus, its EAN-13 form
-- `0040822346130` and its GTIN-14 form `00040822346130` are the same trade
-- item, and GS1 defines the 14-digit right-aligned form as the one they share.
-- If the column took a code as decoded, `UNIQUE (owner, gtin)` would not mean
-- one record per trade item: one person could hold that can three times, its
-- name, size and photo would split across the three rows, the (merchant,
-- abbreviation) pairing of slice A.3 would point at whichever form happened to
-- be scanned first, and A.5's `gtin = ANY(...)` lookup would silently miss the
-- others. That is not hypothetical - decoders differ over whether a US UPC-A
-- comes back as 12 digits or as its zero-prefixed EAN-13 form, and this app
-- ships TWO decoder implementations (WebAssembly and the browser-native API,
-- slices B.1 and B.2), so both forms occur inside one account.
--
-- So the shape CHECK is `^[0-9]{14}$` and nothing else: an unpadded value
-- fails LOUDLY at the first write rather than quietly becoming a second record
-- for a product already known. `toCanonicalGtin`
-- (`packages/shared/src/utils/receiptProductCode.ts`) is the one place that
-- padding happens, and every write path runs it. The padding is lossless -
-- leading zeros carry no information and the check digit is defined over the
-- right-aligned 14-digit form, so it is unchanged - and it never merges
-- packaging levels, because a case pack's GTIN-14 carries a NON-ZERO indicator
-- digit (`10040822346136`) that padding cannot produce. Anything else that
-- keys on a GTIN, starting with slice A.3's pairing table, stores this same
-- canonical form.
--
-- AN 8-DIGIT READ IS NOT CANONICALIZED HERE, IT IS EXPANDED FIRST. A decoder
-- reporting 8 digits read either a UPC-E (a COMPRESSED UPC-A, whose 14-digit
-- form is reached by EXPANDING it back to 12 digits and then right-aligning)
-- or a GTIN-8 (a retail GTIN in its own right, whose canonical form IS the
-- zero-padded one). The digits alone cannot say which, and padding a UPC-E
-- would produce a key that is NOT that trade item's GTIN-14 - the same split
-- into two records this section exists to prevent. So `toCanonicalGtin`
-- returns null for 8 digits, and the decoder layer (slices B.1 and B.2, which
-- hold the symbology) expands a UPC-E to its UPC-A before canonicalizing; a
-- bare EAN-8 read stores no product record in this milestone (US retail
-- packages carry UPC-A or UPC-E). See D10 in the run-state log.
--
-- (Not to be confused with `toGtin13` in `receipt-product-identity.ts`, which
-- right-aligns into 13 to group codes by GS1 company prefix and DROPS a
-- GTIN-14's indicator digit. That is a comparison key for brand siblings and
-- is never stored.)
--
-- A GTIN IS VERIFIED, NEVER READ BY A MODEL (B1). `gtin_provenance` cannot hold
-- `camera_read` or `model_guessed`: a transposed digit is a valid-LOOKING key
-- for somebody else's product, so the schema refuses the two origins that could
-- produce one. What remains is a decoder that validated the check digit, a
-- person who typed it deliberately, or a value carried over from a record that
-- already had it. The check digit itself is the shared contract's job
-- (`packages/shared/src/utils/receiptProductCode.ts`, slice A.4); this table
-- checks the SHAPE, exactly as migration 133 does for `upc`.
--
-- THE NAME NEVER CONTAINS THE SIZE (B2, R1). An 8 oz and a 16 oz jar of the
-- same hummus are two trade items with two barcodes, and they share a name; if
-- the size lived inside the name, correcting one would leave the other wrong
-- and neither would be comparable to the other. So the size is three separate
-- columns - a numeric quantity, a unit from the app's own vocabulary, and an
-- integer pack count - and the name column REFUSES a value carrying a number
-- followed by a unit this app recognises, in ANY of that unit's spellings and
-- whether a space, a hyphen or nothing at all separates them. The spellings are
-- the point: a size is written "12 Pack", "12-Pack" and "12Pack", and the count
-- family alone is written 'ea', 'each', 'ct', 'cnt', 'count', 'pc', 'piece' and
-- 'pieces' for the one token it normalises to, so a pattern listing some of
-- them stores the rest ("Batteries 4 ea" beside "Batteries"). That constraint
-- is not a general size detector; it refuses the one shape B2 exists to prevent
-- ("Sabra Hummus 10 oz", "Coke 2 L", "Paper Towels 12 Pack" and "Paper Towels
-- 12-Pack"). A model or an editor that hands
-- over such a name must split it before writing, and the friendly message for
-- that belongs to the shared schema (A.4) and the routes (A.5) - reaching this
-- constraint means a caller skipped them.
--
-- SIZE IS A MEASURE, NOT MONEY. `numeric` is exact decimal, so 12.5 oz and 1.75
-- L survive storage and arithmetic unrounded. (Money in this codebase stays
-- integer minor units; that rule is about currency, and a measure is not
-- currency.) The unit vocabulary is the token set
-- `packages/shared/src/utils/receiptUnits.ts` normalizes TO, minus the count
-- class, so a value in this column is always one `normalizeReceiptUnit` can
-- price per canonical unit - there is no second vocabulary to keep in step.
--
-- AND A COUNT IS A COUNT, NOT A UNIT (the reason for that "minus"). How many
-- items a package holds is `pack_count` and nothing else. `size_unit` therefore
-- refuses 'ea', the token every count spelling normalises to.
--
-- This is the same argument as the canonical 14-digit GTIN above, one column
-- over: a fact stored in more than one representation splits the identity that
-- is built on it. Take a 12-count package. If a count could ALSO be written as
-- a measure, three rows would all be legal and all mean the same thing -
-- (`size_quantity` 12, `size_unit` 'ea'), (`pack_count` 12), and both together.
-- Which one a record ended up in would be decided by the SPELLING the package
-- printed rather than by a rule: 'ct', 'cnt', 'count', 'each', 'pc' and 'piece'
-- all normalise to 'ea' and would land in the measure columns, while "12 Pack"
-- normalises to nothing (`pk`/`pack` are deliberately not pricing aliases) and
-- could only ever land in `pack_count`. One trade item, two stored shapes, and
-- everything downstream that COMPARES these values breaks quietly: A.5 upserts
-- one row per (owner, gtin), so a second scan of the same package reads as a
-- size disagreement; B11's "an agreeing photo check never raises a provenance"
-- cannot see 12 'ea' and pack 12 as agreeing; B10's cross-owner pooling groups
-- one product into two. The name CHECK below refuses "Eggs 12 ct" AND "Eggs 12
-- Pack" inside the name, so every such package is pushed into these columns and
-- would meet that fork.
--
-- A count is also an integer by nature, and `pack_count` is an `integer` column
-- while `size_quantity` is `numeric(12,4)`: "12.5 ea" would have stored as a
-- measure and means nothing.
--
-- `toStoredProductSize` (packages/shared) is the one place that routing
-- happens, so a caller does not re-derive it and does not discover it by
-- failing this constraint. It reads the pack spellings as counts too, which is
-- what makes "12 ct" and "12 Pack" the same stored row.
--
-- A pack count of 1 is refused for the same reason: a single item is exactly
-- what the ABSENCE of a pack count already says, so storing 1 would be a second
-- spelling of one fact and would read as a disagreement against the record that
-- left it NULL.
--
-- EVERY FACT CARRIES ITS PROVENANCE (R1). A record is assembled from sources of
-- very different strength: a decoder that validated a check digit, a camera
-- that photographed the front of the package, a person who typed a value, a
-- value remembered from an earlier record, and a model that guessed. Storing
-- the value without its origin makes them indistinguishable a week later, and
-- the milestone's rules are all stated in terms of the origin: only a
-- camera-read value may ever leave a budget (B10), an agreeing photo check
-- never RAISES a provenance (B11), and the line view shows the user where each
-- value came from (B15). So each fact's provenance column is NULL exactly when
-- the fact is NULL and set exactly when it is present - a fact with no
-- provenance is rejected, and so is a provenance describing nothing.
--
-- ONE OWNER PER ROW (R2, B4, B5), the same shape migration 135 gave the name
-- memory: `owner_user_id` is the person's own record, read in every budget they
-- open, and `owner_budget_id` is the budget's, read by every member of it.
-- Exactly one is set. Both identity keys are therefore doubled, once per owner,
-- and NULLs compare as distinct in a unique index, so a person and a budget
-- both holding trade item 040822346130 is the ordinary case rather than a
-- conflict - it is precisely what a scan made inside a shared budget writes.
--
-- DELETION IS SLICE C.3's, NOT THIS ONE'S. Both owner foreign keys cascade
-- here, which is migration 135's rule and never orphans a row the one-owner
-- CHECK would refuse. B13 (photos deleted through `pending_storage_deletions`,
-- facts retained and dissociated) is a retention promise that also appears in a
-- published legal document, and the plan gives it its own slice with its own
-- migration if the foreign-key behaviour needs restating. Nothing here presumes
-- that answer.

-- ---------------------------------------------------------------------------
-- 1. The provenance vocabulary.
-- ---------------------------------------------------------------------------
--
-- An enum rather than five repeated CHECK lists: the five values are then
-- defined once, and `pg-to-ts` emits them as a TypeScript union, so a caller
-- cannot invent a sixth origin without the type failing first. Guarded in the
-- DO/EXCEPTION form migration 001 uses for `transaction_source`, because
-- `CREATE TYPE` has no IF NOT EXISTS.

DO $$ BEGIN
  CREATE TYPE public.receipt_fact_provenance AS ENUM (
    'decoder_verified',  -- a barcode decoder read it and the check digit passed
    'camera_read',       -- read off a photograph of the package front
    'typed',             -- a person entered it deliberately
    'remembered',        -- carried over from a record that already held it
    'model_guessed'      -- the parser's or the model's guess, nothing more
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TYPE public.receipt_fact_provenance OWNER TO db_owner;

COMMENT ON TYPE public.receipt_fact_provenance IS
  'Where one stored fact came from, strongest to weakest. The milestone''s rules are stated in these terms: only camera_read may leave a budget (B10), an agreeing photo check never raises a value (B11), and the line view names the origin of each value (B15).';

-- ---------------------------------------------------------------------------
-- 2. The table.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS receipt_product_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,

    -- Exactly one of these two, enforced below.
    owner_user_id uuid REFERENCES users(id) ON DELETE CASCADE,
    owner_budget_id uuid REFERENCES budgets(id) ON DELETE CASCADE,

    -- The identity: a decoder-read retail GTIN, and where that GTIN came from.
    gtin text NOT NULL,
    gtin_provenance receipt_fact_provenance NOT NULL,

    -- Fact 1: what the product is called. Never its size (B2).
    name text,
    name_provenance receipt_fact_provenance,

    -- Fact 2: how much is in the package. Three columns, never a phrase: a
    -- MEASURE of the contents (a quantity and its unit, both or neither) and,
    -- independently, how many items a multipack holds. A count is only ever the
    -- third column - `size_unit` refuses the count token - so one package has
    -- one stored shape however its front spells the count.
    size_quantity numeric(12, 4),
    size_unit text,
    pack_count integer,
    size_provenance receipt_fact_provenance,

    -- Fact 3: the front-of-package photograph. An object path in the existing
    -- receipt image bucket, never the image itself, and never a URL.
    photo_object_path text,
    photo_provenance receipt_fact_provenance,

    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
);

COMMENT ON TABLE receipt_product_records IS
  'What a trade item IS, keyed on its decoder-read GTIN and owned by exactly one of a person (read in every budget they open) or a budget (read by every member). Holds a name with no size in it, a package size as separate quantity/unit/pack-count columns, a front-of-package photo path, and the provenance of every one of those facts (R1, B2).';

COMMENT ON COLUMN receipt_product_records.gtin IS
  'Retail GTIN in its canonical 14-digit right-aligned form, the one representation a UPC-A, an EAN-13 and a GTIN-14 of the same trade item share (packages/shared toCanonicalGtin). Narrower than receipt_line_items.upc, which holds a code as PRINTED and may be a produce PLU (B1).';
COMMENT ON COLUMN receipt_product_records.gtin_provenance IS
  'How this GTIN was obtained. Never camera_read or model_guessed: a transposed digit is a valid-looking key for the wrong product (B1).';
COMMENT ON COLUMN receipt_product_records.name IS
  'Display name for the trade item, with NO size component - an 8 oz and a 16 oz item share this name and differ only in the size columns (B2).';
COMMENT ON COLUMN receipt_product_records.size_quantity IS
  'How much is IN the package, as an exact decimal measure (not money, and never a float), paired with size_unit. Never a count of items - that is pack_count. NULL together with size_unit when the measure is unknown.';
COMMENT ON COLUMN receipt_product_records.size_unit IS
  'Measure token from packages/shared/src/utils/receiptUnits.ts (RECEIPT_MEASURE_UNIT_TOKENS: every token normalizeReceiptUnit emits EXCEPT the count token), so a stored measure is always one it can price per canonical unit and a count has exactly one home.';
COMMENT ON COLUMN receipt_product_records.pack_count IS
  'How many items the package holds, and the ONLY column that answers that: "12 ct", "12 Each" and "12 Pack" all store here (packages/shared toStoredProductSize). Independent of the measure - a 12-pack of 12 fl oz cans has both, a 12-pack of unstated size has only this - and at least 2, since a single item is what no pack count already means.';
COMMENT ON COLUMN receipt_product_records.photo_object_path IS
  'Object path of the front-of-package photograph in the existing receipt image bucket. Stored once per barcode per owner (R13); never published to the community pool (B7).';

-- ---------------------------------------------------------------------------
-- 3. Exactly one owner (R2).
-- ---------------------------------------------------------------------------

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_one_owner;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_one_owner
  CHECK ((owner_user_id IS NULL) <> (owner_budget_id IS NULL));

-- ---------------------------------------------------------------------------
-- 4. The key, once per owner.
-- ---------------------------------------------------------------------------
--
-- These two constraints are also the lookup indexes. A.5's precedence read is
-- (owner_user_id = $me AND gtin = ANY(...)) unioned with
-- (owner_budget_id = ANY($my budgets) AND gtin = ANY(...)), so both lead with
-- the owner exactly as the reads do.
--
-- "Once per owner" only means one record per TRADE ITEM because `gtin` holds
-- the canonical 14-digit form and nothing else (section 5). Keyed on a code as
-- decoded, these constraints would let one owner hold the same can of hummus
-- under each of its three representations.

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_user_gtin_unique;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_user_gtin_unique
  UNIQUE (owner_user_id, gtin);

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_budget_gtin_unique;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_budget_gtin_unique
  UNIQUE (owner_budget_id, gtin);

-- ---------------------------------------------------------------------------
-- 5. What a GTIN may look like (B1).
-- ---------------------------------------------------------------------------
--
-- Shape only, and exactly one shape: the canonical 14-digit form described in
-- the header. A 12-digit UPC-A or a 13-digit EAN-13 is REFUSED here rather
-- than stored beside its own other representations - the caller canonicalizes
-- with `toCanonicalGtin` first, and skipping that is a loud error instead of a
-- duplicate identity. An all-zero code is a decoder artefact, not a trade
-- item. The CHECK DIGIT is validated by the one shared contract every write
-- path runs (A.4), so it is not re-implemented in SQL where it would be a
-- second definition free to drift.

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_gtin_shape;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_gtin_shape
  CHECK (gtin ~ '^[0-9]{14}$' AND gtin !~ '^0+$');

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_gtin_origin;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_gtin_origin
  CHECK (gtin_provenance IN ('decoder_verified', 'typed', 'remembered'));

-- ---------------------------------------------------------------------------
-- 6. The name carries no size (B2).
-- ---------------------------------------------------------------------------
--
-- A number followed by a unit this app recognises is a size, and a size does
-- not belong in the name column when three columns exist for it.
--
-- WHAT SEPARATES THE NUMBER FROM THE UNIT IS PART OF THE RULE. A package size
-- is written "12 Pack", "12-Pack" and "12Pack", and a hyphen is the COMMONEST
-- of the three in the names a model or an editor hands over. An earlier form of
-- this pattern allowed only whitespace there, which meant the very example this
-- constraint exists to refuse - "Paper Towels 12 Pack" - stored the moment it
-- was spelled "Paper Towels 12-Pack", and B2 broke exactly where it was meant
-- to hold: two products where there is one, and a size no report can price. So
-- the separator is optional whitespace, an optional hyphen, optional whitespace.
-- The unit itself may carry the abbreviating period a register and a package
-- both print ("100 fl. oz", "5 lb."), which `normalizeReceiptUnit` accepts as
-- an alias and which must therefore be refused here too.
--
-- AND THE UNIT LIST IS THE WHOLE VOCABULARY, EVERY SPELLING OF IT. The rule is
-- "a number followed by a unit this app recognises", so the alternation below
-- must cover every alias `normalizeReceiptUnit` accepts - a WIDER set than the
-- ten measure tokens `receipt_product_records.size_unit` stores, and wider
-- still than a count, which that column does not store at all. The count family
-- is where that matters most, because it has the most spellings and the fewest
-- letters: 'ea', 'each', 'ct', 'cnt', 'count', 'pc', 'piece' and 'pieces' all
-- name the one thing `pack_count` holds, so "Batteries 4 ea", "Eggs 12 Each"
-- and "Straws 24 pc" are the same defect as "Eggs 12 ct" and a size in the name
-- either way. An earlier form of this pattern listed only 'ct' and 'count' out
-- of that family and let the rest through. The integration test now walks
-- `RECEIPT_UNIT_ALIASES` against THIS constraint, so an alias the shared module
-- gains and this pattern does not turns it red rather than silently storing.
-- 'pk'/'pack'/'packs' and the plural 'pcs' are here as well although the
-- normalizer refuses them: a pack of unknown size is not comparable per item so
-- it may not be STORED as a unit, but "12 Pack" written inside a name is a size
-- all the same, and the two rules are about different things.
--
-- The pattern still requires a non-alphanumeric boundary on both sides, which
-- is what keeps it a rule about SIZES rather than about numbers: "Advil 200 mg"
-- (mg is not in the vocabulary), "Trader Joe's 5 Grain Bread" ("Grain" is not
-- "gram"), "7 Up", "Vitamin B 12 Liquid" ("Liquid" is not "L") and
-- "Mack's 50 Ear Plugs" ("Ear" is not "ea") all store. A blank name is not a
-- name.

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_name_shape;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_name_shape
  CHECK (
    name IS NULL
    OR (
      btrim(name) <> ''
      AND name !~* ('(^|[^0-9])[0-9]+([.,][0-9]+)?[[:space:]]*-?[[:space:]]*'
                 || '(oz|ounces?|lb|lbs|pounds?|g|grams?|kg|kilograms?'
                 || '|fl[.]?[[:space:]]*oz|fluid[[:space:]]*ounces?'
                 || '|pt|pints?|qt|quarts?|gal|gallons?'
                 || '|ml|milliliters?|millilitres?|l|liters?|litres?'
                 || '|ea|each|ct|cnt|count|pcs?|pieces?|pk|packs?)'
                 || '([^0-9a-z]|$)')
    )
  );

-- ---------------------------------------------------------------------------
-- 7. The size is three typed columns, never a phrase (R1).
-- ---------------------------------------------------------------------------
--
-- A quantity with no unit is a bare number and a unit with no quantity is not a
-- size, so those two are both-or-neither. A zero or negative measure is not a
-- size either, and a pack must hold at least two items: zero is not a package,
-- and one is what NULL already says (see the header - a fact with two stored
-- spellings splits the identity built on it).
--
-- The unit list below is `RECEIPT_MEASURE_UNIT_TOKENS` in
-- packages/shared/src/utils/receiptUnits.ts: the set `normalizeReceiptUnit` can
-- EMIT, minus its count class. Two rules, one list.
--
--   1. Not the wider set of ALIASES it accepts on the way in ('gallon',
--      'fl. oz'). A token this column took but that module could not resolve
--      would be a measure stored and then unpriceable by every report.
--   2. Not the count token 'ea'. How many items are in the package is
--      `pack_count`, and only `pack_count`, so that one fact has one stored
--      shape whether the package printed "12 ct", "12 Each" or "12 Pack" (the
--      header states the identity argument in full; `toStoredProductSize` is
--      the routing every write path runs).
--
-- The list necessarily exists twice - a CHECK cannot import TypeScript - so the
-- integration test reads THIS constraint back out of `pg_constraint` and
-- asserts its tokens are exactly `RECEIPT_MEASURE_UNIT_TOKENS`: adding 'pk' or
-- restoring 'ea' here and nowhere else turns it red. That test also asserts the
-- measure tokens and the count tokens PARTITION `RECEIPT_UNIT_TOKENS`, so a
-- future count unit added to the shared module cannot go missing from both
-- sides of the split.

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_size_shape;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_size_shape
  CHECK (
    (size_quantity IS NULL) = (size_unit IS NULL)
    AND (size_quantity IS NULL OR size_quantity > 0)
    AND (pack_count IS NULL OR pack_count > 1)
  );

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_size_unit_known;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_size_unit_known
  CHECK (
    size_unit IS NULL
    OR size_unit IN ('oz', 'lb', 'g', 'kg', 'floz', 'pt', 'qt', 'gal',
                     'ml', 'l')
  );

-- ---------------------------------------------------------------------------
-- 8. No fact without its provenance, and no provenance without its fact (R1).
-- ---------------------------------------------------------------------------
--
-- `gtin_provenance` needs no such CHECK: the GTIN is NOT NULL, so its origin is
-- mandatory by column definition. The size's provenance covers the whole triple
-- because the three columns are read as one fact - "what is in the package" -
-- and a pack count read off a photo alongside a typed quantity is not a case
-- the milestone has; when it arises it splits, and the split is a migration,
-- not a caller convention. It therefore names ALL THREE size columns rather
-- than two: naming a subset would make a half-written size fail here, on the
-- provenance, instead of on the shape constraint that actually describes it.
--
-- NOTE on re-running: the unique-constraint drops below cannot execute once
-- A.3's `receipt_product_pairings` references the indexes they own. Migrations
-- run once, so this is not a live defect, but the file does not advertise
-- idempotency it would not have.

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_name_provenance;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_name_provenance
  CHECK ((name IS NULL) = (name_provenance IS NULL));

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_size_provenance;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_size_provenance
  CHECK (
    (size_provenance IS NULL)
      = (size_quantity IS NULL AND size_unit IS NULL AND pack_count IS NULL)
  );

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_photo_provenance;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_photo_provenance
  CHECK ((photo_object_path IS NULL) = (photo_provenance IS NULL));

-- A decoder returns DIGITS. It never produces a name and never produces a
-- package size, so `decoder_verified` is not an origin either of those facts can
-- have. `gtin_provenance` and `photo_provenance` already restrict their values
-- on exactly this argument; leaving these two unrestricted let the strongest
-- origin in the enum be written onto a fact that cannot have earned it, where it
-- would outrank every legitimate origin and never be correctable. B10, B11 and
-- B15 are all ordered on that value, so the gap mattered.
ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_name_origin;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_name_origin
  CHECK (
    name_provenance IS NULL
    OR name_provenance IN ('camera_read', 'typed', 'remembered', 'model_guessed')
  );

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_size_origin;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_size_origin
  CHECK (
    size_provenance IS NULL
    OR size_provenance IN ('camera_read', 'typed', 'remembered', 'model_guessed')
  );

-- A photograph has exactly two origins: the person pointed a camera at the
-- package, or the record inherited a photo already taken for this barcode
-- (R13 stores one per barcode per owner). Nothing else produces one - a model
-- never does, and nothing outside the app ever supplies one (B7).
ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_photo_origin;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_photo_origin
  CHECK (
    photo_provenance IS NULL
    OR photo_provenance IN ('camera_read', 'remembered')
  );

ALTER TABLE receipt_product_records
  DROP CONSTRAINT IF EXISTS receipt_product_records_photo_shape;
ALTER TABLE receipt_product_records
  ADD CONSTRAINT receipt_product_records_photo_shape
  CHECK (photo_object_path IS DISTINCT FROM '');

-- ---------------------------------------------------------------------------
-- 9. Housekeeping.
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS update_receipt_product_records_updated_at
  ON receipt_product_records;
CREATE TRIGGER update_receipt_product_records_updated_at
  BEFORE UPDATE ON receipt_product_records
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

ALTER TABLE receipt_product_records OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_product_records TO db_app;
