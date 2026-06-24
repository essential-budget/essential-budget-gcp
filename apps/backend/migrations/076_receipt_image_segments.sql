-- Migration 076: Multi-segment receipt images (long receipts).
--
-- User requirement (2026-06-12, post-Plan-1): a long receipt may need
-- several overlapping photos. Segments belong to ONE receipt row and are
-- merged by a single vision call; the canonical Storage layout derives
-- segment paths from the count:
--   receipts/{budgetId}/{receiptId}.jpg        (segment 1, also the thumbnail source)
--   receipts/{budgetId}/{receiptId}_seg2.jpg   (segment 2)
--   receipts/{budgetId}/{receiptId}_seg3.jpg   (segment 3)
-- Recorded in the receipts plan tracker as a scoped add to Plan 1.

ALTER TABLE receipts ADD COLUMN IF NOT EXISTS image_segment_count smallint DEFAULT 1 NOT NULL;
