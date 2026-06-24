-- Migration 079: receipt insight notification types (Plan 2, Phase 2.0c).
--
-- Extends the notifications type CHECK constraint (pattern: migrations 059,
-- 068) for the two opt-in receipt push types:
--   - receipt_price_low   ("Milk just hit the lowest price you've seen"),
--                          created fire-and-forget from the parse worker;
--   - receipt_recap_annual ("Your Year in Receipts is ready"), created by the
--                          January announcement cron.
--
-- REMINDER from the 2026-05-07 incident: a notification type NOT in this
-- constraint fails silently at insert when the caller swallows errors -- which
-- both of these creators do (fire-and-forget / per-user catch). The 2.0c push
-- integration tests exercise the real insert path, so a missing type is loud
-- there instead of silent in production.
--
-- No unique index is added: idempotency for the annual announcement is a
-- per-year pre-check in the creator (the cron runs once a year, unlike the
-- hourly bill-due digest that needs migration 068's index), and the price-low
-- push is bounded by the ~2/month cadence cap, not by row uniqueness.

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'notifications_type_check'
  ) THEN
    ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;
  END IF;

  ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
    CHECK (type IN (
      -- Sharing / collaboration
      'budget_invite', 'budget_updated', 'access_changed', 'access_revoked',
      'budget_deleted', 'user_left', 'owner_demoted',
      -- Community publishing
      'theme_published', 'icon_set_published',
      -- Bank linking (Plaid). Added in migration 059.
      'plaid_reauth_required', 'plaid_consent_expiring', 'plaid_connection_restored',
      -- Bill due digest (daily reminder cron). Added in migration 068.
      'bill_due_digest',
      -- Receipt insights (opt-in retention pushes). Added in migration 079.
      'receipt_price_low', 'receipt_recap_annual',
      -- Catch-all for ad-hoc system notices
      'system'
    ));
END $$;
