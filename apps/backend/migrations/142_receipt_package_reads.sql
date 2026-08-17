-- Migration 142: the held package read (photo-first product capture, slice
-- A.1; requirements P1 and P3, decisions D5 and D12).
--
-- WHY A TABLE FOR SOMETHING THAT LIVES AN HOUR. The photo-first capture flow
-- reads the front of a package with the model BEFORE the barcode is scanned:
-- the person photographs the front, the server reads name, size and pack
-- count off it, the person confirms or edits them, and only then does the
-- barcode scan write the product record. Between the read and the write the
-- facts have to live somewhere, and the one place they must NOT live is the
-- client: the write derives the provenance of every fact ITSELF, `camera_read`
-- when the confirmed value equals what the model read and `typed` when the
-- person changed it, and it can only do that by comparing against a copy of
-- the read the client never held. A client-claimed provenance is exactly the
-- leak into the community pool that B10 forbids (only `camera_read` values may
-- leave a budget), so the read is held here, server-side, and the write
-- consumes it (D5).
--
-- ONE ROW IS ONE READ OF ONE PHOTOGRAPH, BOUND TO ITS BYTES. `photo_sha256` is
-- the hex SHA-256 of the DECODED photo bytes, computed by the server on the
-- read and again on the write, so a read can only be consumed by a write that
-- resends the same photograph: re-encoding the base64, or sending a different
-- picture under a held read's id, matches nothing. The write path locks the
-- row (`SELECT ... FOR UPDATE`) and deletes it (`DELETE ... RETURNING`) inside
-- its own transaction, so a read is single-use and no consumed row survives.
--
-- THE FACTS ARE TYPED COLUMNS, NOT JSON, for one reason: the write compares
-- them with the confirmed values, and it must compare like with like. `name`,
-- `size_quantity`, `size_unit` and `pack_count` hold the read AFTER the same
-- normalisers the product-record write applies (`productNameSchema`,
-- `toStoredProductSize`), in the same shapes `receipt_product_records`
-- stores (migration 136): a measure to four decimals, a unit token, an
-- integer count of at least 2. `numeric(12, 4)` rather than bare `numeric`
-- for that reason - the record column rounds to that scale on the way in, and
-- a held value with more decimals could never equal the record it is
-- compared against.
--
-- LIFETIME. A read is usable for one hour, decided by the repository against
-- `created_at`; abandoned rows are purged by the same person's next read
-- (rows older than one day are deleted before the new one is inserted), so
-- there is no cleanup job and no row outlives its owner's next photograph by
-- more than a day. Both foreign keys cascade: a deleted account or budget
-- takes its pending reads with it (D12).
--
-- ACCESS. Every statement the repository issues embeds the caller: the insert
-- carries the `budget_access` edit check, the lock joins it, and the purge and
-- the consume are scoped to `user_id`. Nothing here is readable across users;
-- the row is the caller's own transient state.
--
-- Idempotent: IF NOT EXISTS throughout, constraints dropped and re-added.

CREATE TABLE IF NOT EXISTS receipt_package_reads (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,

    -- Whose read, and in which budget it may be consumed.
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    budget_id uuid NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,

    -- Hex SHA-256 of the decoded photograph bytes, computed server-side.
    photo_sha256 char(64) NOT NULL,

    -- The facts as read, already normalised (see the header). Each may be
    -- NULL: a read that found nothing is still a read, and still held, so the
    -- write can tell "the model saw no name and the person typed one" (typed)
    -- from "the model read this name and the person kept it" (camera_read).
    name text,
    size_quantity numeric(12, 4),
    size_unit text,
    pack_count integer,

    -- Which model produced the read ('stub' under E2E_STUB_PARSE).
    model text NOT NULL,

    created_at timestamptz DEFAULT now() NOT NULL
);

COMMENT ON TABLE receipt_package_reads IS
  'A front-of-package model read held server-side between the photo step and the barcode step of a capture (photo-first capture P1/D5). Bound to the photo by SHA-256 of its bytes, usable for one hour, consumed once by the product-record write inside its transaction, purged by the owner''s next read after a day.';
COMMENT ON COLUMN receipt_package_reads.photo_sha256 IS
  'Lowercase hex SHA-256 of the DECODED photo bytes, computed by the server on the read and again on the write, so a read can only be consumed by a write carrying the same photograph.';
COMMENT ON COLUMN receipt_package_reads.name IS
  'The product name the model read, after productNameSchema (no size in it), or NULL when it read none.';
COMMENT ON COLUMN receipt_package_reads.size_quantity IS
  'The measure the model read, after toStoredProductSize (rounded to the scale receipt_product_records stores), paired with size_unit. NULL together with size_unit when no measure was read.';
COMMENT ON COLUMN receipt_package_reads.size_unit IS
  'Measure token from RECEIPT_MEASURE_UNIT_TOKENS, as toStoredProductSize emits it. Never the count token: a count is pack_count.';
COMMENT ON COLUMN receipt_package_reads.pack_count IS
  'How many items the front said the package holds, at least 2, or NULL. Independent of the measure, exactly as on receipt_product_records.';
COMMENT ON COLUMN receipt_package_reads.model IS
  'The model id that produced the read, or ''stub'' under E2E_STUB_PARSE. Carried onto nothing; recorded so a held read is attributable.';

-- ---------------------------------------------------------------------------
-- 1. Shape rules, the same ones the record column states (migration 136).
-- ---------------------------------------------------------------------------
--
-- A hash that is not 64 lowercase hex characters was not computed by the
-- server. A blank name is not a name. A quantity with no unit is a bare
-- number and a unit with no quantity is not a size, so those two are
-- both-or-neither; a zero or negative measure is not a size; a pack holds at
-- least two items (one is what NULL already says). The unit vocabulary is not
-- restated here: the value is only ever compared, never priced, and the
-- record it may become is what enforces the list.

ALTER TABLE receipt_package_reads
  DROP CONSTRAINT IF EXISTS receipt_package_reads_photo_sha256_shape;
ALTER TABLE receipt_package_reads
  ADD CONSTRAINT receipt_package_reads_photo_sha256_shape
  CHECK (photo_sha256 ~ '^[0-9a-f]{64}$');

ALTER TABLE receipt_package_reads
  DROP CONSTRAINT IF EXISTS receipt_package_reads_name_shape;
ALTER TABLE receipt_package_reads
  ADD CONSTRAINT receipt_package_reads_name_shape
  CHECK (name IS NULL OR btrim(name) <> '');

ALTER TABLE receipt_package_reads
  DROP CONSTRAINT IF EXISTS receipt_package_reads_size_shape;
ALTER TABLE receipt_package_reads
  ADD CONSTRAINT receipt_package_reads_size_shape
  CHECK (
    (size_quantity IS NULL) = (size_unit IS NULL)
    AND (size_quantity IS NULL OR size_quantity > 0)
    AND (pack_count IS NULL OR pack_count > 1)
  );

-- ---------------------------------------------------------------------------
-- 2. The purge's index: the caller's rows, oldest first.
-- ---------------------------------------------------------------------------
--
-- `create` deletes the caller's rows older than a day before inserting, and
-- that is the only scan this table ever sees that is not by primary key.

CREATE INDEX IF NOT EXISTS idx_receipt_package_reads_user_created
  ON receipt_package_reads (user_id, created_at);

-- ---------------------------------------------------------------------------
-- 3. Ownership and grants.
-- ---------------------------------------------------------------------------

ALTER TABLE receipt_package_reads OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_package_reads TO db_app;
