-- Migration 067: Web push notification infrastructure.
--
-- Two new user-scoped tables (like user_settings; NOT budget-scoped):
--
-- 1. fcm_tokens: one row per device/browser FCM registration, multi-device
--    per user. platform is 'web' for now; the planned native Android app will
--    register its own FCM tokens into this same table with platform =
--    'android' and reuse the dispatch service unchanged.
--
-- 2. notification_prefs: per-type, per-channel alert opt-ins plus bill-digest
--    settings. Preferences control ALERTS only (in-app toast, OS push); they
--    never hide rows from the notifications page or the unread badge.
--    types jsonb shape: {"bill_due_digest": {"inApp": true, "push": false}}.
--    An absent key means "use the type's default from the channel matrix"
--    (packages/shared/src/constants/notification-channels.ts).
--
-- See docs/plans/push-notifications-plan.md section 6.1.

CREATE TABLE IF NOT EXISTS fcm_tokens (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token text NOT NULL UNIQUE,
  platform text NOT NULL DEFAULT 'web' CHECK (platform IN ('web', 'android', 'ios')),
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_fcm_tokens_user_id ON fcm_tokens(user_id);

CREATE TABLE IF NOT EXISTS notification_prefs (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  -- Master push switch; set true on first token registration.
  push_enabled boolean NOT NULL DEFAULT false,
  -- Per-type alert channel toggles; absent key = type default.
  types jsonb NOT NULL DEFAULT '{}',
  bill_lead_days integer NOT NULL DEFAULT 3 CHECK (bill_lead_days BETWEEN 1 AND 14),
  delivery_hour integer NOT NULL DEFAULT 9 CHECK (delivery_hour BETWEEN 0 AND 23),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE fcm_tokens OWNER TO db_owner;
ALTER TABLE notification_prefs OWNER TO db_owner;

GRANT SELECT, INSERT, UPDATE, DELETE ON fcm_tokens TO db_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON notification_prefs TO db_app;
