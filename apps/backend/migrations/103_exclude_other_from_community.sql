-- Migration 103: community pricing must never aggregate the `other` canonical
--
-- `other` is the taxonomy's catch-all for products the scanner could not
-- confidently classify. Aggregating its prices mixes unrelated products, so
-- any "community median for other" is meaningless - and the clarify-products
-- flow (this change) now gives users a way to move lines OUT of `other`, so
-- the catch-all is explicitly a not-priceable state.
--
-- The contribution job (receipt-contribution.job.ts) now skips `other` lines
-- at the source; this migration purges what already landed. Idempotent: both
-- deletes are no-ops on re-run.

DELETE FROM shared_price_facts WHERE product_canonical = 'other';

DELETE FROM community_price_rollups WHERE product_canonical = 'other';
