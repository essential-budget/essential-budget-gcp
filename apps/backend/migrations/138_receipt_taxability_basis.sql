-- Migration 138: say which receipts' per-line taxability was ever CHECKED
-- (barcode identity milestone, slice E.7; requirement R24, defect D-074).
--
-- WHAT IS WRONG WITH THE ROWS ALREADY STORED. Until the D-072 fix, the parse
-- prompt defined the per-line tax field as a printed pair ("T = taxable, F =
-- not"), so on a register that prints two marks the model read the one BEFORE
-- the price, which is the food / SNAP eligibility flag rather than the tax
-- code. Every `receipt_line_items` row written before that fix therefore holds
-- food eligibility in `is_taxable` wherever the merchant prints that column.
-- Where the state does not tax groceries the two columns agree and the stored
-- value is right by coincidence; in a state that taxes groceries, every food
-- line is stored non-taxable although it was taxed. The year-end tax report
-- hands `is_taxable` to the shared D12 allocation
-- (`packages/shared/src/utils/receiptTaxAllocation.ts`), whose base is the set
-- of lines flagged taxable, so those receipts allocate a printed tax across too
-- small a base, inflate every deductible line's share, and the CSV still
-- labelled that number "printed codes".
--
-- WHAT THE FIX AFTER IT LOOKS LIKE NOW (slice E.1). The letter table is gone:
-- `PRINTED_TAX_CODE_MEANING` and `readPrintedTaxability` no longer exist,
-- because five real receipts print `T`, `F`, `X`, `N`, `O`, `M`, `B`, `P`, `V`,
-- `NP`, `FN`, `TT` and `Blnc` between them and no table of meanings can hold
-- that. `corroborateTaxability` (`receipt-parse.schema.ts`) instead checks the
-- model's per-line answer against what the receipt says about ITS OWN tax - the
-- printed marks read as opaque tokens that must separate the taxed lines from
-- the untaxed ones, and the money, where the claimed base at the receipt's own
-- printed or implied rate must reproduce the printed tax - and WITHHOLDS the
-- taxability it cannot reconcile. Nothing re-reads a stored row, so that fix
-- reaches new scans only. This migration is what tells the two apart.
--
-- WHY A LABEL AND NOT A DATA REPAIR. Three reasons, all of them in D-074:
--
--   1. The value cannot be recomputed in SQL. Taxability is now decided by an
--      arithmetic check over the WHOLE receipt (its printed tax, its printed
--      base and rate, its per-line marks), not by a letter with a meaning, and
--      D-074 is explicit that the rule must stay ONE rule and never a second
--      copy in SQL that can drift from it. The report therefore re-runs the
--      real `corroborateTaxability` over the stored rows of a receipt labelled
--      `unchecked` here, and withholds exactly what the receipt does not
--      support - the same decision the parse seam makes, at the read boundary.
--   2. Withdrawing `is_taxable` to NULL in place would destroy the model's
--      original read, which is not recoverable, to change no money at all: NULL
--      and `false` are the same value to the allocation base
--      (`receiptTaxAllocation.ts`, `baseLines`). What actually has to change is
--      the receipt's claim to precision, and that is a label.
--   3. A human's correction must survive this, and the only thing the schema
--      records about that is `receipts.user_corrected` - see below.
--
-- WHY `ADD COLUMN ... DEFAULT` AND NOT AN `UPDATE`. The default supplied by
-- ADD COLUMN applies to every existing row without rewriting the table and
-- without firing a row trigger, and this table has two that a mass UPDATE would
-- fire: `update_receipts_updated_at` would stamp `now()` on every receipt in
-- the estate (flattening `listRecentAcrossBudgets`, which orders by it, and
-- resetting the stuck-parse clock), and `trg_receipts_enqueue_contribution`
-- watches a column list this does not touch but is the kind of thing a
-- table-wide UPDATE invites. Re-running this migration re-labels nothing: the
-- ADD COLUMN is skipped, and the second statement moves the DEFAULT only, which
-- is what new rows inherit and not what old rows hold.
--
-- WHAT `user_corrected` DOES AND DOES NOT RECORD, stated exactly, because the
-- report leans on it. It is the ONLY record in this schema of a human having
-- corrected a receipt. It is per RECEIPT, never per line and never per field,
-- so it cannot say that TAXABILITY specifically was corrected. Since I8 / OD-1
-- it is set only when a save changed a field that reaches shared data
-- (`receipt-shared-data-diff.ts`): `is_taxable` is such a field, so a hand
-- correction of taxability always sets it, but so does any money or quantity
-- edit, and a name-only edit sets nothing at all. It is therefore a SUPERSET of
-- "taxability was corrected by hand", and the tax report uses it in the only
-- direction that superset is safe in: a receipt carrying a human correction is
-- never re-corroborated and never has a value withdrawn, at the price of some
-- hand-edited receipts keeping an unchecked taxability. Those receipts are
-- reported as unverified rather than as checked, so the report never claims
-- more about them than it knows.
--
-- KNOWN RESIDUE, RECORDED HERE RATHER THAN LEFT TO BE DISCOVERED. A backup
-- restore inserts a NEW `receipts` row (`backup.repository.ts`), so a backup
-- taken before the taxability fix re-enters the database labelled
-- `corroborated`, carrying line taxability that was never checked. Closing that
-- needs the restore write path to carry the label with the data, which is a
-- change to a file this slice does not own; it is written up in D-074's
-- resolution.

ALTER TABLE receipts
  ADD COLUMN IF NOT EXISTS taxability_basis text NOT NULL DEFAULT 'unchecked';

-- Everything stored before this migration is labelled by the statement above.
-- From here on a receipt is written by the pipeline that corroborates
-- taxability against the receipt's own tax, so that is what a new row inherits.
ALTER TABLE receipts
  ALTER COLUMN taxability_basis SET DEFAULT 'corroborated';

ALTER TABLE receipts
  DROP CONSTRAINT IF EXISTS receipts_taxability_basis_check;
ALTER TABLE receipts
  ADD CONSTRAINT receipts_taxability_basis_check
  CHECK (taxability_basis IN ('unchecked', 'corroborated'));

COMMENT ON COLUMN receipts.taxability_basis IS
  'How this receipt''s per-line is_taxable values were arrived at: ''corroborated'' = parsed by the pipeline that checks each line against the receipt''s own printed tax and withholds what it cannot reconcile (corroborateTaxability, E.1); ''unchecked'' = recorded before that check existed (D-074), so the tax report re-corroborates those rows at read time and never calls their allocation printed-code precise.';

-- Ownership + runtime grants are table-level and already cover a new column;
-- re-asserted here (idempotent) so this migration is self-describing.
ALTER TABLE receipts OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipts TO db_app;
