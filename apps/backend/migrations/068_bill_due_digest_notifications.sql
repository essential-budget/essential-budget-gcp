-- Migration 068: bill_due_digest notification type.
--
-- 1. Extends the notifications type CHECK constraint (pattern: migration
--    059). REMINDER from the 2026-05-07 incident: a notification type NOT
--    in this constraint fails silently at insert when callers swallow
--    errors. The digest job in this same PR exercises the real insert path
--    in its tests.
--
-- 2. Adds a partial unique index so a user can have at most ONE unread
--    digest per local day (pattern: migration 060). The digest creator
--    inserts with ON CONFLICT DO NOTHING against this index, making the
--    hourly cron + Cloud Scheduler retries race-safe: the second insert is
--    a no-op and triggers no SSE event and no push.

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
      -- Catch-all for ad-hoc system notices
      'system'
    ));
END $$;

-- One unread digest per user per local day, race-safe.
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unread_digest_unique
  ON notifications (user_id, type, (data->>'digestDate'))
  WHERE read_at IS NULL AND type = 'bill_due_digest';
