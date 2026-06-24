-- Migration 094: receipt provenance on transactions (product-budget-item-mapping
-- + tracked-posting plan, section 4.2, Step 3).
--
-- Itemized receipt posting (Step 3) creates one transaction per mapped tracking
-- Item, grouped from a receipt's product lines, feeding the existing
-- accumulate-then-resolve engine. A posted transaction needs to know it came
-- from a receipt so reversal/idempotency can find "the transactions this receipt
-- posted" and so per-line detail can be reconstructed from the receipt + the
-- mapping at read time (no per-line join table for V1).
--
-- We add a nullable `receipt_id` for that provenance. We deliberately do NOT
-- extend the `transaction_source` enum (the design's 'receipt' value): that enum
-- is owned by the bootstrap superuser, not db_owner, so a db_owner migration
-- cannot ALTER it portably across environments. receipt_id is the functional
-- discriminator; receipt-posted rows carry source='manual' (they are user-driven,
-- not bank-reconciled, so they stay clear of the bank-reconciliation logic that
-- keys on source='bank-reconciled').
--
-- transactions is partitioned, so the column + index propagate to all partitions.

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS receipt_id uuid;

-- Reversal + idempotency lookups: "this receipt's posted transactions".
CREATE INDEX IF NOT EXISTS idx_transactions_receipt
  ON transactions (budget_id, receipt_id)
  WHERE receipt_id IS NOT NULL;
