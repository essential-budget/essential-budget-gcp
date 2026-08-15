-- Migration 140: where a receipt line's SIZE came from, and what that lets it
-- do (barcode identity milestone, slice C.4; requirement R14, decision B10).
--
-- B10: only camera-read values may ever leave a budget; typed values never do.
-- Until now the community price pool had no way to honour that at the level
-- where it matters. The contribution job (`receipt-contribution.job.ts`) reads
-- `receipts` and `receipt_line_items` and nothing else; neither table carried a
-- provenance column; and `receipt_product_records` (migration 136), which does
-- carry one per fact, has no foreign key to a receipt or to a line. So there
-- was no column the job could read to tell a size a machine read from a size a
-- person typed. This migration adds it.
--
-- WHY THE SIZE SPECIFICALLY, AND NOT EVERY FIELD. The size is the field that
-- NORMALIZES a contribution. Since migration 108 a fact's price is the rate per
-- canonical unit, computed by `priceReceiptLine` from the line's `quantity` and
-- `unit`; a line with no recognized unit is not contributed at all (a
-- per-package price across unknown pack sizes is not comparable, and pooling
-- them produced invalid community numbers once already). So the size is the one
-- private input that silently rescales a published number, and B9 keeps sizes
-- local precisely because normalization happens BEFORE contribution. The other
-- fields are covered where they already were: `receipts.user_corrected`
-- withdraws a whole receipt the moment a save changes anything the pool reads
-- (`receipt-shared-data-diff.ts`), and that guard is untouched here. This
-- column is a SECOND, line-local guard, not a replacement for it.
--
-- WHAT THREAT IT ANSWERS THAT `user_corrected` DOES NOT. `user_corrected` is a
-- property of the receipt and of the person editing it. The path this milestone
-- opens is different: a scan binds a trade item to a line, and that trade item's
-- record carries its own `size_quantity`/`size_unit` with its own
-- `size_provenance`, which may be `typed` (a person entered the package size) or
-- `camera_read` (the front-of-package model read it off the packaging). A size
-- that arrives on a line by that route was typed by nobody who touched THIS
-- receipt, so no receipt-level flag would ever notice it. The line has to carry
-- the origin with the value, or the value arrives laundered.
--
-- THE OPPOSITE DESIGN WAS CONSIDERED AND REFUSED. Having the job read the size
-- from `receipt_product_records` instead of from the line would make a line that
-- prints NO unit newly contributable, because the record would supply one. That
-- BROADENS what leaves a budget - it publishes rates for lines the pool has
-- never seen a basis for - and this slice only ever narrows. The size the pool
-- normalizes by stays the size on the line; what is new is that the line now
-- says where it got it.

-- ---------------------------------------------------------------------------
-- 1. The column.
-- ---------------------------------------------------------------------------
--
-- Same enum as the product record's facts (`receipt_fact_provenance`, migration
-- 136), because the rules are written in that vocabulary and a second, parallel
-- vocabulary is how two sets of rules drift apart. It qualifies the PAIR
-- `quantity` + `unit` - the line's measure - exactly as
-- `receipt_product_records.size_provenance` qualifies its own size triple.
--
-- NOT NULL WITH A DEFAULT, and the default is a claim about the world rather
-- than a placeholder. Every writer of this table today - the parse
-- (`completeParse`), the line-items editor (`replaceLineItems`) and backup
-- restore - reaches ONE statement, `insertLineItems`, and what it stores in
-- `quantity`/`unit` is what a language model read off a photograph of the
-- receipt. That is `model_guessed`, in this milestone's own published words:
-- `ReceiptProvenanceModal.tsx` renders it as "Guessed - read off the receipt
-- photo, nobody has confirmed it", and reserves `camera_read` for "read from the
-- product's own barcode or package, NOT from the paper". Recording the paper
-- read as `camera_read` would put a word on that modal that is not true.
--
-- A backfill is therefore unnecessary rather than skipped: the default IS the
-- correct value for every row that exists, and Postgres materializes it without
-- rewriting the table.

ALTER TABLE receipt_line_items
  ADD COLUMN IF NOT EXISTS size_provenance receipt_fact_provenance
  NOT NULL DEFAULT 'model_guessed'::receipt_fact_provenance;

COMMENT ON COLUMN receipt_line_items.size_provenance IS
  'Where this line''s measure (quantity + unit) came from. Decides whether the line may normalize a community price fact: only camera_read (read off the package) and model_guessed (read off the receipt photo) may, and typed and remembered never may (R14, B10). Defaults to model_guessed because that is what every writer of this table stores today - a model''s read of a photograph of the receipt.';

-- ---------------------------------------------------------------------------
-- 2. A decoder never reads a size.
-- ---------------------------------------------------------------------------
--
-- The same shape migration 136 used to keep `gtin_provenance` off the two
-- origins that cannot produce a GTIN. A barcode decoder returns a KEY and a
-- check digit, never how much is in the package (B1, B2), so a size claiming
-- that origin is a write bug, and the strongest provenance in the vocabulary is
-- exactly the one a write bug would most like to claim. Refuse it in the schema
-- rather than in a comment.

ALTER TABLE receipt_line_items
  DROP CONSTRAINT IF EXISTS receipt_line_items_size_provenance;
ALTER TABLE receipt_line_items
  ADD CONSTRAINT receipt_line_items_size_provenance
  CHECK (size_provenance <> 'decoder_verified'::receipt_fact_provenance);

-- No index. Every read of this column is already inside a scan of ONE receipt's
-- lines, which `idx_receipt_line_items_receipt` serves and which is tens of rows
-- at most; nothing looks a line up BY provenance. Migration 132 refused an index
-- on `upc` for the same reason, and an unused index is weight on every line
-- write.

-- ---------------------------------------------------------------------------
-- 3. Say in the schema what the facts table may never hold.
-- ---------------------------------------------------------------------------
--
-- The other half of R14 is that no photograph ever reaches the community pool
-- (B7: redistributing brand packaging to strangers carries supplier exposure
-- this feature does not need). That is true today by ABSENCE - `shared_price_facts`
-- has no photo, image or object-path column, and the job selects none - and an
-- absence is the one property a reader of the schema cannot see the reason for.
-- The comment states it where the next person to add a column will be standing;
-- the integration test asserts the column set itself, so adding one turns red.

COMMENT ON TABLE shared_price_facts IS
  'Staging facts for the community price pool: one row per eligible, opt-in, machine-read line item, carrying no user foreign key (identity is reduced to the one-way salted contributor_key) and read only by the rollup job. It holds NO photograph, image or object path, and must not gain one: product photos never publish to the community (B7, R14). A line may produce a row here only when its size_provenance says a machine read the measure (B10).';

-- Ownership and runtime grants are table-level and already cover a new column;
-- re-asserted here (idempotent) so this migration is self-describing.
ALTER TABLE receipt_line_items OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_line_items TO db_app;
