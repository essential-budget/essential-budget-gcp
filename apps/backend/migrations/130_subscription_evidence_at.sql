-- ============================================================================
-- 130: Record how fresh the evidence behind subscriptions.subscription_id is,
--      so a replayed payment can only move that identity FORWARD
-- ============================================================================
-- `subscriptions.subscription_id` names the Paddle subscription this row is
-- currently on. It is the identity the hourly reconciliation sweep re-reads
-- from Paddle, so whatever it points at is what the sweep is willing to cancel
-- the user's account over.
--
-- Three writers set it, and only one of them is present-tense:
--
--   * `subscription.created`               - a signed webhook, happening now;
--   * `processTransactionCompleted`        - a completed transaction, which the
--                                            hourly job REPLAYS at arbitrary
--                                            ages (creating a chargeback
--                                            adjustment modifies the
--                                            transaction it adjusts, so a
--                                            year-old payment can re-enter the
--                                            `updated_at[GTE]` window), and
--                                            which the authenticated
--                                            `POST /api/credits/reconcile/:id`
--                                            endpoint can be pointed at by the
--                                            user;
--   * migration/backfill.
--
-- Last-write-wins is therefore wrong for the money path. A user who churned and
-- resubscribed sits on a NEW Paddle id (Paddle Billing cannot reactivate a
-- canceled subscription); replaying an old transaction for the DEAD one used to
-- overwrite the live id with it. The sweep would then re-read the dead id, get
-- `canceled` from Paddle, and run the full cancellation chain - owner
-- demotions, share revocations, credit revocation, every Plaid connection
-- removed - against a customer who is paying. None of that is reversible.
--
-- `canceled_at` / `premium_lapsed_at` cannot answer this: they record when the
-- row stopped being entitled, not when its current identity was established,
-- and the whole premise of the recovery job is that the cancellation webhook
-- may never have arrived.
--
-- So the identity carries its own clock. Every write that sets
-- `subscription_id` stamps it (the moment of the webhook, or the transaction's
-- `billed_at` for a payment), and a payment may only re-point the row at a
-- DIFFERENT subscription when its money is newer than what is stamped here.
-- See `SubscriptionWriteGuard.payment` in
-- apps/backend/src/repositories/subscription.repository.ts and
-- docs/core-platform/features/subscriptions/billing-recovery.md.

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS subscription_evidence_at TIMESTAMPTZ;

COMMENT ON COLUMN subscriptions.subscription_evidence_at IS
  'When the evidence that established subscription_id was created: the moment of the Paddle webhook, or the transaction''s billed_at for a payment-driven write. A replayed payment may only move subscription_id to a different subscription when its money is newer than this. NULL only while subscription_id is NULL.';

-- Backfill: an existing row's identity was established by some write at or
-- before its last one, so `updated_at` is the freshest defensible stamp for it.
-- It errs conservatively - it can only refuse an identity change that a precise
-- clock would have allowed, never allow one it would have refused - and every
-- later write replaces it with the real evidence time. Rows with no
-- subscription id stay NULL: there is no identity to protect yet.
UPDATE subscriptions
SET subscription_evidence_at = updated_at
WHERE subscription_evidence_at IS NULL
  AND subscription_id IS NOT NULL;

-- The table already belongs to db_owner and db_app already holds CRUD on it
-- (a new column inherits the table's grants), so no ownership or grant change
-- is needed here. Restated so the intent is not mistaken for an omission:
ALTER TABLE subscriptions OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON subscriptions TO db_app;
