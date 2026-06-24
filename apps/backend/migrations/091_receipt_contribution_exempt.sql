-- Migration 091: contribution-exemption for restored/imported receipts (Fix C,
-- 2026-06-21-receipt-storage-and-contribution-integrity.md).
--
-- A restored/imported receipt is a recovered RECORD, not an original capture, so
-- it must never feed the shared community price pool. Re-ingesting the same real
-- purchase would either double-count (same user restoring into another budget:
-- same contributor_key, drags the median) or fabricate a distinct contributor
-- (a backup imported by a DIFFERENT user: a new contributor_key, corrupting the
-- k>=20 guarantee). A durable per-row marker is set on restore/import and
-- excluded by BOTH the enqueue trigger (here) AND the contribution job's
-- eligibility query (belt-and-suspenders, since the trigger re-fires on later
-- edits such as user_corrected).
--
-- It does NOT affect personal, budget-scoped price history: a restored receipt
-- is legitimately what THAT budget paid, so price-history.service keeps counting
-- it. Only the shared pool excludes it. Existing rows default false (unchanged).

ALTER TABLE receipts
  ADD COLUMN IF NOT EXISTS contribution_exempt boolean NOT NULL DEFAULT false;

-- Recreate the enqueue trigger (migration 086) with the exemption in the WHEN
-- clause, so an exempt receipt never enters the contribution outbox at all. The
-- function fn_enqueue_receipt_contribution() and the watched UPDATE OF columns
-- are unchanged; contribution_exempt is intentionally NOT in the UPDATE OF list
-- because it is set once at creation and never flipped afterward.
DROP TRIGGER IF EXISTS trg_receipts_enqueue_contribution ON receipts;
CREATE TRIGGER trg_receipts_enqueue_contribution
  AFTER INSERT OR UPDATE OF
    parse_status, needs_review, user_corrected, receipt_date,
    store_country, duplicate_of_receipt_id, created_by_user_id
  ON receipts
  FOR EACH ROW
  WHEN (NEW.parse_status = 'C'
        AND NEW.created_by_user_id IS NOT NULL
        AND NEW.contribution_exempt = false)
  EXECUTE FUNCTION fn_enqueue_receipt_contribution();
