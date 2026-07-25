-- ============================================================================
-- 108: Receipt reports rebuild - basis-normalized community prices
-- ============================================================================
-- The community price pool previously stored whatever "effective price" a
-- contributor's line produced (a printed per-unit price, total/quantity, or a
-- whole line total) keyed by the RAW printed unit string ('gal'/'GAL'/'gallon'
-- were three different cells) and the RAW parser-emitted city/postal strings
-- ('SACRAMENTO' vs the reader's 'Sacramento' could never match). Cells were
-- therefore fragmented below k-anonymity and their medians pooled
-- incompatible price bases.
--
-- The rebuilt contribution job (receipt-contribution.job.ts) now writes:
--   - unit: the CANONICAL class token only ('oz' weight, 'floz' volume,
--     'ea' count), never a raw printed string;
--   - unit_price: the rate per canonical unit, fractional cents (a rate is a
--     ratio, not a money amount - integer cents would flatten small per-unit
--     rates like 2.7 cents/fl oz to 3);
--   - city/postal normalized to match the read side's us_zip_codes casing.
--   - package-basis lines (no recognized unit) are no longer contributed:
--     per-package prices across unknown pack sizes are not comparable.
--
-- This migration widens the price columns to carry fractional rates and
-- queues a full rebuild of the pool through the existing incremental
-- contribution pipeline (delete all facts, enqueue every potentially
-- eligible receipt of currently-sharing scanners; the nightly job re-inserts
-- them under the new normalization, and the next rollup republishes cells).

-- 1. Fractional rates.
ALTER TABLE shared_price_facts
  ALTER COLUMN unit_price TYPE numeric(12, 4);

ALTER TABLE community_price_rollups
  ALTER COLUMN median_unit_price TYPE numeric(12, 4),
  ALTER COLUMN p25_unit_price TYPE numeric(12, 4),
  ALTER COLUMN p75_unit_price TYPE numeric(12, 4);

-- 2. Rebuild the pool under the new normalization. Published cells are
-- replaced wholesale: the old cells' raw-unit keys can never match the new
-- read path, so leaving them would only strand dead rows. (Decision-8
-- stickiness concerns cells dropping below k between runs, not a
-- schema-level rebuild.)
DELETE FROM shared_price_facts;
DELETE FROM community_price_rollups;
DELETE FROM community_area_density;

-- 3. Enqueue re-contribution for every receipt that could be eligible from a
-- currently-sharing scanner. The queue PK collapses duplicates; the
-- contribution job re-applies its full eligibility filter per receipt, so
-- over-enqueueing here is safe (ineligible receipts net to zero facts).
INSERT INTO shared_price_contribution_queue (receipt_id, op, enqueued_at)
SELECT r.id, 'U', now()
FROM receipts r
WHERE r.parse_status = 'C'
  AND r.needs_review = false
  AND r.user_corrected = false
  AND r.duplicate_of_receipt_id IS NULL
  AND r.contribution_exempt = false
  AND r.receipt_date IS NOT NULL
  AND r.store_country IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM receipt_share_settings s
    WHERE s.user_id = r.created_by_user_id AND s.enabled
  )
ON CONFLICT (receipt_id) DO UPDATE SET op = 'U', enqueued_at = now();
