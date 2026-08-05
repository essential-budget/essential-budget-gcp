-- ============================================================================
-- 110: Track when Premium lapsed, so paused Plaid connections can be reaped
-- ============================================================================
-- Plaid bills a monthly subscription fee per connected Item and keeps billing
-- "even if no API calls are made for the Item or API calls cannot be
-- successfully made for the Item (e.g. because the Item is in an error
-- state)" (plaid.com/docs/account/billing). Only /item/remove ends that
-- subscription. A user whose payment fails therefore keeps costing money for
-- connections they cannot use.
--
-- Cancellation already removes every Item immediately (subscription.ts,
-- 'subscription.canceled'), and Paddle auto-cancels after its 30-day dunning
-- window, so the normal path is covered. What is not covered is a MISSED
-- cancel webhook: that Item bills forever, and the paddle-reconciliation job
-- that might have caught it is paused in production and only inspects
-- completed transactions.
--
-- The nightly reaper needs to know how long a subscription has been lapsed.
-- There is no status-change timestamp today: `updated_at` is touched by every
-- webhook, and Paddle retries a failed payment up to seven times across those
-- 30 days, so a timer keyed on `updated_at` would keep resetting and never
-- fire. Hence an explicit stamp, set on the transition out of 'active' and
-- cleared on the way back in (subscription.repository.upsert).

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS premium_lapsed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS plaid_removal_warned_at TIMESTAMPTZ;

COMMENT ON COLUMN subscriptions.premium_lapsed_at IS
  'When this subscription last left the active state. NULL while active. Anchors the grace period before the nightly job removes the user''s Plaid items, which Plaid bills for regardless of whether they can be used.';

COMMENT ON COLUMN subscriptions.plaid_removal_warned_at IS
  'When the user was told their bank connections are scheduled for removal. NULL while active, so a recovered subscription is warned again if it lapses a second time.';

-- The reaper scans for lapsed subscriptions every night. Partial index: rows
-- with a NULL stamp are the healthy majority and are never scanned.
CREATE INDEX IF NOT EXISTS idx_subscriptions_premium_lapsed_at
  ON subscriptions (premium_lapsed_at)
  WHERE premium_lapsed_at IS NOT NULL;

-- Backfill: an existing non-active subscription has no stamp, so the reaper
-- would have no clock for it. Stamping NOW() rather than a guessed past date
-- deliberately grants every pre-existing lapse a full fresh grace period
-- instead of deleting a backlog of connections on the first run.
UPDATE subscriptions
SET premium_lapsed_at = NOW()
WHERE premium_lapsed_at IS NULL
  AND status <> 'active';
