-- Migration 059: Extend notifications_type_check to cover Plaid notification types
--
-- Problem
-- -------
-- The Plaid webhook handler creates notifications when an item-status change
-- arrives from Plaid:
--   * ITEM:ERROR (login required)         -> 'plaid_reauth_required'
--   * ITEM:USER_PERMISSION_REVOKED        -> 'plaid_reauth_required' (with reason)
--   * ITEM:LOGIN_REPAIRED                 -> 'plaid_connection_restored'
--   * ITEM:PENDING_EXPIRATION             -> 'plaid_consent_expiring'
--
-- The notification creators land in apps/backend/src/repositories/notification.repository.ts.
-- The mobile client renders titles and bodies for all three types via
-- apps/mobile/src/core/features/notifications/components/NotificationItem.tsx.
--
-- The CHECK constraint at notifications.type was last updated in migration 028
-- and predates these Plaid notification types, so any insert from the webhook
-- path fails with `notifications_type_check`. The webhook handler swallows the
-- error (it returns 200 to Plaid regardless) and the notification never
-- reaches the user's inbox. End-to-end this means the Plaid notification
-- feature does not ship today even though the code paths around it exist.
--
-- Fix
-- ---
-- Drop the constraint and recreate it with the three Plaid notification types
-- added to the allowed list. The set of allowed types now matches the runtime
-- senders: every notification.repository.ts `create()` call site corresponds
-- to one entry here, plus the legacy entries from migration 028.
--
-- Why a CHECK and not an enum: the existing schema uses a TEXT column with a
-- CHECK constraint, and that pattern is preserved across migrations to avoid
-- the column-type rewrite that would come with switching to a Postgres enum.
-- Adding new values is a straightforward DROP + ADD CHECK.
--
-- Idempotent: drops the existing constraint by name and recreates with the
-- complete list. Safe to re-run.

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
      'budget_invite',
      'budget_updated',
      'access_changed',
      'access_revoked',
      'budget_deleted',
      'user_left',
      'owner_demoted',
      -- Community publishing
      'theme_published',
      'icon_set_published',
      -- Bank linking (Plaid). Added in migration 059. The webhook handler
      -- emits these on ITEM-status webhooks; the mobile inbox renders them.
      'plaid_reauth_required',
      'plaid_consent_expiring',
      'plaid_connection_restored',
      -- Catch-all for ad-hoc system notices created by ops/admin tooling
      'system'
    ));
END $$;

-- Note: 'app_update' notifications are constructed at read-time in
-- apps/backend/src/routes/notifications.routes.ts (merged into the response
-- payload from the app_updates table), not stored in the notifications table,
-- so they do not need to appear in this CHECK.
