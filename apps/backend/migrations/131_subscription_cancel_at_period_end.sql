-- ============================================================================
-- 131: Persist whether the subscription is scheduled to cancel at period end
-- ============================================================================
-- Defect D-061. The `subscription.updated` webhook has always COMPUTED this
-- (`scheduled_change.action === 'cancel'` ->
-- `updateData.cancelAtPeriodEnd = true`, apps/backend/src/routes/subscription.ts),
-- the API has always serialized it, and the subscription page has always had a
-- "Will cancel on ..." row gated on it - but there was no column, so the
-- repository upsert dropped the key on the floor, `transformToFrontend` read a
-- field PostgreSQL never returned, and every response said `false`. The banner
-- could not render for anyone.
--
-- PADDLE SEMANTICS (verified 2026-08-09 against the current documentation,
-- https://developer.paddle.com/api-reference/subscriptions/get-subscription and
-- https://developer.paddle.com/webhooks/subscriptions/subscription-updated):
--
--   * `scheduled_change` is `{action, effective_at, resume_at}` where `action`
--     is `cancel`, `pause`, or `resume`, and it is NULL when no change is
--     pending. Only a `cancel` action concerns this column.
--   * `subscription.updated` fires when a scheduled change is CREATED **and**
--     when it is REMOVED, so both edges arrive: the flag is set and cleared by
--     the same handler. It may also fire immediately after a dedicated
--     lifecycle event such as `subscription.canceled`.
--   * While a cancellation is merely SCHEDULED the subscription stays `active`
--     and keeps billing period data; `current_billing_period` becomes null only
--     once the status is `canceled` or `paused`. So this flag is the ONLY
--     signal that distinguishes "premium, renewing" from "premium, ending on
--     the date already shown as the next billing date".
--
-- NOT NULL DEFAULT FALSE: the absence of a scheduled cancellation is a real,
-- knowable state, not missing information, and PostgreSQL adds a defaulted
-- column without rewriting the table. Every pre-existing row is correct at
-- FALSE except one that is mid-scheduled-cancel right now, which reads as
-- "renewing" until it is repaired. What repairs it is the hourly
-- reconciliation sweep, which re-reads each Paddle-backed subscription and now
-- converges this column onto Paddle's `scheduled_change` as well as onto its
-- status (`reconcileSubscriptionWithPaddle` ->
-- `decideSubscriptionConvergence`, apps/backend/src/services/
-- subscription-lifecycle.service.ts). The rotation covers up to 100 rows an
-- hour, so the backfill is the sweep itself.
--
-- The sweep is also the ONLY reconciliation this column has, which is why it
-- was built with it. `subscription.updated` is its sole live writer -
-- cancellation happens in Paddle's hosted portal, so this app never initiates
-- one - and that is exactly the webhook class defects D-059/D-060 exist
-- because it gets dropped. Note that waiting for the NEXT webhook does not
-- fix a mid-cancel row: when the scheduled cancellation EXECUTES, Paddle
-- reports status `canceled` with `scheduled_change` null, so that webhook
-- writes FALSE and the subscriber never sees the notice they were owed.
--
-- WHO CLEARS IT is one rule in the repository's ON CONFLICT clause rather than
-- a habit spread across callers (the `premium_lapsed_at` precedent, migration
-- 118): an explicit value from a caller always wins; otherwise a write that
-- moves the row onto a DIFFERENT Paddle subscription clears it (a resubscribe
-- mints a new id and inherits no scheduled change - without this a fresh paying
-- subscriber would be told they are about to be canceled), and so does a write
-- that records the terminal `canceled` status (nothing is "scheduled" once it
-- has happened). See `queryUpsert` in
-- apps/backend/src/repositories/subscription.repository.ts.

ALTER TABLE subscriptions
  ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN subscriptions.cancel_at_period_end IS
  'True while Paddle reports a scheduled_change with action=cancel: the subscription stays premium until current_period_end and then ends. Set and cleared by the subscription.updated webhook, and re-derived hourly from Paddle by the reconciliation sweep when that webhook is lost; also cleared when the row moves to a different Paddle subscription or reaches the terminal canceled status. Drives the "Will cancel on ..." row on the subscription page (defect D-061).';

-- The table already belongs to db_owner and db_app already holds CRUD on it (a
-- new column inherits the table's grants), so no ownership or grant change is
-- needed here. Restated so the intent is not mistaken for an omission:
ALTER TABLE subscriptions OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON subscriptions TO db_app;
