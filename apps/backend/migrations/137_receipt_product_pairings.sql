-- Migration 137: the pairing - what THIS store's printed shorthand IS
-- (barcode identity milestone, slice A.3; requirement R4, decisions B1, B3,
-- B4, B5, B14).
--
-- WHY THIS TABLE IS THE CENTRE OF THE MILESTONE (B3). Scanning a package tells
-- you what a trade item is, and migration 136 stores that. But five of the six
-- sampled chains print NO barcode on the receipt, so on the next visit the same
-- product arrives as `GW ORG LS BLK BNS` again, with nothing tying it to the
-- can that was scanned. The valuable output of a scan is therefore not the
-- name: it is the PAIRING, the recorded fact that at this merchant that printed
-- shorthand IS trade item 00040822346130. With the pairing in place a later
-- receipt from that merchant resolves the line to the product - its name, its
-- size, its photo - with no second scan (R4). Without it, a scan pays off once,
-- on the receipt it was made against, and the feature is worth almost nothing
-- at five chains in six.
--
-- THE KEY IS MIGRATION 134's KEY, DELIBERATELY. `(merchant_normalized,
-- abbreviation)` here means exactly what it means on `receipt_product_names`:
-- `abbreviation` is what
-- `packages/shared/src/utils/receiptLineAbbreviation.ts` produces from the
-- line's printed text (upper-cased, whitespace-collapsed, with everything the
-- register worked out AT THE TILL cut away), and `merchant_normalized` is what
-- `normalizeMerchantString` already stores on `receipts.merchant_normalized`.
-- Two keys computed two ways would resolve differently on the same line, which
-- is the whole failure this milestone exists to end, so both sides read the one
-- shared function. The key is merchant-SCOPED for migration 134's reason
-- (D-075): an abbreviation means something only at the register that printed
-- it, and there is no cross-merchant join to build.
--
-- BOTH HALVES OF THE KEY ARE MANDATORY HERE. Migration 134 needed a
-- both-or-neither CHECK because that table also holds rows keyed on a printed
-- CODE, for which the merchant and the abbreviation are legitimately absent.
-- This table has one key and one only, so half of it is not a weaker row, it is
-- a row that can never be looked up: `NOT NULL` on both columns says so in the
-- strongest available form, and a receipt whose merchant did not parse simply
-- records no pairing (I5, migration 134's rule, unchanged).
--
-- AND THE KEY IS STORED IN ONE SPELLING. `GW ORG LS BLK BNS`, `gw org ls blk
-- bns` and `GW  ORG LS BLK BNS` are one label written three ways, and a key
-- column that accepted all three would resolve a line to whichever spelling
-- happened to be written first - one product read as several, which is
-- migration 136's canonical-GTIN argument (section 5) applied to a TEXT key.
-- Both normalizers already produce exactly one spelling (upper-cased,
-- single-spaced, trimmed), so the CHECK below states that as a property of the
-- column rather than as something every future caller has to remember. Note
-- that `receipt_product_names` carries the same rule by construction - every
-- write there runs the same normalizers - but does NOT state it as a
-- constraint, and this migration does not add one: that CHECK would be
-- validated against rows written before it, which is a production data
-- question and not this slice's to answer.
--
-- WHAT IT POINTS AT: A TRADE ITEM THE SAME OWNER HOLDS. The payload is a GTIN
-- in the canonical 14-digit right-aligned form migration 136 defined, for that
-- migration's reasons, and it is a FOREIGN KEY to the product record rather
-- than a loose string. A pairing pointing at a GTIN its owner has no record of
-- resolves to nothing - it is a promise the read cannot keep - and one pointing
-- at ANOTHER owner's record would resolve a shared budget's line into somebody's
-- personal record, which is precisely the boundary B4 and B5 draw. Two composite
-- foreign keys enforce it, one per owner, and each is enforced only for the rows
-- of its own owner: a foreign key whose columns include a NULL imposes nothing
-- (MATCH SIMPLE), so a budget-owned pairing is checked against the budget's
-- records and a user-owned pairing against the person's.
--
-- ONE LABEL, ONE TRADE ITEM, PER OWNER. The unique constraints are over the key
-- and not over the key plus the GTIN: a label resolving to two trade items
-- resolves to neither, so a later scan CORRECTS the pairing (an upsert on the
-- key) rather than adding a rival to it. The reverse is deliberately
-- unconstrained - one trade item legitimately carries many labels, because
-- Publix and Target print different shorthand for the same can, and one
-- merchant may reprint its own over time.
--
-- ONE OWNER PER ROW (R2, B4, B5), the shape migrations 135 and 136 already use:
-- `owner_user_id` is the person's own pairing, read in every budget they open,
-- and `owner_budget_id` is the budget's, read by every member of it. Exactly one
-- is set, so the key is doubled once per owner. NULLs compare as distinct in a
-- unique index, so a person and a budget both pairing `GW ORG LS BLK BNS` is the
-- ordinary case rather than a conflict: it is what a scan made inside a shared
-- budget writes, and it is what the precedence read (the person's row wins) is
-- built on. Which rows a scan actually writes is the repository's, and slice
-- A.5's to prove.
--
-- HOW WE KNOW, NOT JUST WHAT WE KNOW (B1). A pairing is an identity claim, so
-- it carries where the claim came from, and the vocabulary is the SAME rule as
-- `receipt_product_records.gtin_provenance` because the fact it qualifies is
-- the same fact: a GTIN. A decoder that validated the check digit, a person who
-- typed the code deliberately, or a value carried over from a record that
-- already held it. Never `camera_read` and never `model_guessed` - a digit a
-- model read off an image is a valid-LOOKING key for somebody else's product,
-- and here it would be worse than on the record, because a wrong pairing keeps
-- resolving every future receipt from that merchant to the wrong trade item
-- silently.
--
-- NO RECEIPT, AND NO LINE (B14). Nothing here points at the receipt or the line
-- the scan was made against. Product knowledge survives deleting the purchase
-- that introduced it, and a pairing tied to a receipt would be deleted with it -
-- taking the one thing the scan was worth.
--
-- DELETION. A pairing follows the record it points at (cascade), which follows
-- its owner (migration 135's rule, carried into 136). The retention promise
-- about photographs and dissociated facts (B13) is tripwire zone 3 and belongs
-- to slice C.3; a pairing holds no photo and no personal text, and nothing here
-- presumes that answer.

CREATE TABLE IF NOT EXISTS receipt_product_pairings (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,

    -- Exactly one of these two, enforced below.
    owner_user_id uuid,
    owner_budget_id uuid,

    -- The key: what the register printed, normalized, and where it printed it.
    merchant_normalized text NOT NULL,
    abbreviation text NOT NULL,

    -- What that label IS, and how we know.
    gtin text NOT NULL,
    pairing_provenance receipt_fact_provenance NOT NULL,

    created_at timestamptz DEFAULT now() NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
);

COMMENT ON TABLE receipt_product_pairings IS
  'What a merchant''s printed shorthand IS: (merchant, abbreviation) resolved to a trade item''s canonical GTIN, owned by exactly one of a person or a budget. The payoff of a scan at the five chains in six that print no barcode - a later receipt from that merchant resolves the line with no second scan (R4, B3).';

COMMENT ON COLUMN receipt_product_pairings.merchant_normalized IS
  'Normalized printed merchant (receipts.merchant_normalized, normalizeMerchantString), the scope of the key: an abbreviation means something only at the register that printed it (D-075).';
COMMENT ON COLUMN receipt_product_pairings.abbreviation IS
  'The line abbreviation as normalized by packages/shared receiptLineAbbreviation.ts - the same value receipt_product_names keys on, computed by the same function so the two cannot resolve one line differently.';
COMMENT ON COLUMN receipt_product_pairings.gtin IS
  'The trade item this label resolves to, in the canonical 14-digit right-aligned form of migration 136, and a foreign key to the owner''s own product record: a pairing never points outside its owner, and never at a record that does not exist.';
COMMENT ON COLUMN receipt_product_pairings.pairing_provenance IS
  'How this label was tied to that trade item. Same vocabulary as receipt_product_records.gtin_provenance, and for the same reason: never camera_read and never model_guessed, because a wrong pairing resolves every later receipt from this merchant to the wrong product (B1).';

-- ---------------------------------------------------------------------------
-- 1. Exactly one owner (R2).
-- ---------------------------------------------------------------------------

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_one_owner;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_one_owner
  CHECK ((owner_user_id IS NULL) <> (owner_budget_id IS NULL));

-- ---------------------------------------------------------------------------
-- 2. It points at a trade item its OWN owner holds.
-- ---------------------------------------------------------------------------
--
-- The owner columns carry no separate foreign key to `users` or `budgets`:
-- these two already require a product record owned by the same owner, and that
-- record's own foreign keys cascade from the person and the budget. A second
-- pair of constraints would enforce a guarantee that is already enforced, and
-- pay for it in a second index and a second lock on every delete.

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_user_record_fkey;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_user_record_fkey
  FOREIGN KEY (owner_user_id, gtin)
  REFERENCES receipt_product_records (owner_user_id, gtin)
  ON DELETE CASCADE;

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_budget_record_fkey;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_budget_record_fkey
  FOREIGN KEY (owner_budget_id, gtin)
  REFERENCES receipt_product_records (owner_budget_id, gtin)
  ON DELETE CASCADE;

-- ---------------------------------------------------------------------------
-- 3. One label, one trade item, per owner.
-- ---------------------------------------------------------------------------
--
-- These are also the lookup indexes, and they lead with the owner exactly as
-- the reads do: one receipt resolves with
-- (owner_user_id = $me AND merchant_normalized = $store
--  AND abbreviation = ANY($labels on this receipt)), unioned with the same over
-- the budgets the person can read.
--
-- "The budgets the person can read" is never a list a caller hands in.
-- `owner_budget_id` names a budget; it does not prove membership of one, so the
-- budget half of that read joins `budget_access` on
-- (budget_id = owner_budget_id AND shared_with_user_id = $pgUserId) inside the
-- same statement, exactly as every other budget-scoped read in this codebase
-- does, and a write additionally requires `permission IN ('edit','owner')`
-- (B17: scanning already does). The foreign keys below stop a pairing from
-- pointing outside its owner; only that join stops the wrong PERSON from
-- reading the owner.

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_user_label_unique;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_user_label_unique
  UNIQUE (owner_user_id, merchant_normalized, abbreviation);

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_budget_label_unique;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_budget_label_unique
  UNIQUE (owner_budget_id, merchant_normalized, abbreviation);

-- NO INDEX ON `gtin` ALONE, DELIBERATELY. The other direction - every label
-- that resolves to one trade item - has no reader in this milestone, and the
-- cascade above does not need one either: both constraints LEAD with the owner
-- column, and the delete the foreign key issues is
-- (owner_user_id = $1 AND gtin = $2), so it drives one of them rather than
-- scanning the table. An index whose only justification is a read nobody makes
-- is write cost paid every scan. A later slice that needs the reverse lookup
-- adds it against that reader.

-- ---------------------------------------------------------------------------
-- 4. The key's shape: one spelling, both halves, never blank.
-- ---------------------------------------------------------------------------
--
-- What both normalizers produce, stated as a property of the column: no
-- lowercase, no leading or trailing space, no run of spaces, no tab and no
-- newline. A key stored in a second spelling matches nothing on the next
-- receipt while looking perfectly correct in the row.

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_key_shape;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_key_shape
  CHECK (
    merchant_normalized ~ '^[^[:space:]]+( [^[:space:]]+)*$'
    AND merchant_normalized !~ '[[:lower:]]'
    AND abbreviation ~ '^[^[:space:]]+( [^[:space:]]+)*$'
    AND abbreviation !~ '[[:lower:]]'
  );

-- ---------------------------------------------------------------------------
-- 5. What it may point at, and how it may have been learned.
-- ---------------------------------------------------------------------------
--
-- The GTIN shape is migration 136's, restated because this column is the one a
-- caller writes without necessarily touching that table: the canonical
-- 14-digit form and nothing else, so a pairing and a record cannot key one
-- trade item two ways. (The foreign key would refuse an unpadded value anyway,
-- since no record can hold one; this says WHY, and it fails on the shape rather
-- than on a missing record.)

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_gtin_shape;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_gtin_shape
  CHECK (gtin ~ '^[0-9]{14}$' AND gtin !~ '^0+$');

ALTER TABLE receipt_product_pairings
  DROP CONSTRAINT IF EXISTS receipt_product_pairings_origin;
ALTER TABLE receipt_product_pairings
  ADD CONSTRAINT receipt_product_pairings_origin
  CHECK (pairing_provenance IN ('decoder_verified', 'typed', 'remembered'));

-- ---------------------------------------------------------------------------
-- 6. Housekeeping.
-- ---------------------------------------------------------------------------

DROP TRIGGER IF EXISTS update_receipt_product_pairings_updated_at
  ON receipt_product_pairings;
CREATE TRIGGER update_receipt_product_pairings_updated_at
  BEFORE UPDATE ON receipt_product_pairings
  FOR EACH ROW EXECUTE FUNCTION fn_trigger_update_updated_at();

ALTER TABLE receipt_product_pairings OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_product_pairings TO db_app;
