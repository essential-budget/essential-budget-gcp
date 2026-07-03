-- Migration 104: rebuild the transaction_hashes registry from the rows it
-- is derived from.
--
-- transaction_hashes is a derived, TTL'd (90-day) dedup index over the
-- `transactions` rows: the bank-feed matcher and the receipt posting engine
-- use it to answer "has this item already seen this hash?". The durable copy
-- of every hash lives ON the transaction row itself (`transactions.hash`).
--
-- Two code paths corrupted the registry by treating it as per-item instead of
-- per-row (both fixed alongside this migration):
--   1. Event-save (`updateTransactions`) diffed the item's ENTIRE registry
--      against one event's incoming rows, deleting guards belonging to the
--      item's other events and to receipt postings.
--   2. Event-delete (`createHistoryEntry`, status D) deleted ALL of the
--      item's hashes instead of only the archived rows'.
--
-- This rebuild re-registers the hashes those wipes dropped, sourced from:
--   a. ACTIVE rows (in_history = false) - their guards must always exist;
--   b. RESOLVED archived rows (history status 'R') - resolve deliberately
--      keeps guards so the same bank transaction / receipt-item pair cannot
--      re-match a new event while the actual sits in History.
-- Rows archived by event DELETION (history status 'D') are deliberately NOT
-- restored: their guards are removed by design to allow re-matching.
--
-- Scoped to the 90-day retention window (processed_date mirrors the
-- transaction date, matching the engine's bulkInsertHashes): anything older
-- would be removed by fn_cleanup_old_transaction_hashes(90) regardless.
-- Idempotent: the (item_id, hash) unique key makes re-runs no-ops.

INSERT INTO transaction_hashes (item_id, hash, processed_date, schedule_id)
SELECT t.item_id, t.hash, t.date, t.schedule_id
FROM transactions t
WHERE t.hash IS NOT NULL
  AND t.in_history = false
  AND t.date >= CURRENT_DATE - 90
ON CONFLICT (item_id, hash) DO NOTHING;

INSERT INTO transaction_hashes (item_id, hash, processed_date, schedule_id)
SELECT t.item_id, t.hash, t.date, t.schedule_id
FROM transactions t
INNER JOIN history h ON h.id = t.history_id
WHERE t.hash IS NOT NULL
  AND t.in_history = true
  AND h.status = 'R'
  AND t.date >= CURRENT_DATE - 90
ON CONFLICT (item_id, hash) DO NOTHING;
