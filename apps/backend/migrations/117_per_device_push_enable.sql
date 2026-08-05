-- ============================================================================
-- 117: Per-device push enablement (defect D-017)
-- ============================================================================
-- The push master toggle is labelled "Enable on this device"
-- (NotificationSettingsModal), but it wrote the single account-level
-- notification_prefs.push_enabled flag, and dispatch fans out to EVERY
-- registered token once that flag is on. Turning the toggle off on one phone
-- silently stopped push on all of the user's devices. Only the OS permission
-- and the token registration were ever per-device.
--
-- The owner's decision (2026-07-31) was to make the flag match the label
-- rather than reword the label, so enablement moves onto the token row, which
-- is already the per-device record.
--
-- Deleting the token on disable would NOT have worked, and that is why this
-- column exists: usePushToken re-registers the token on every app start while
-- OS permission is granted (FCM rotates tokens), so a deleted row comes
-- straight back and push silently resumes on a device the user turned off.
-- The same reasoning already produced the "re-syncs never flip the master
-- switch" guarantee on the account flag; this column inherits it per device.

ALTER TABLE fcm_tokens
  ADD COLUMN IF NOT EXISTS push_enabled boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN fcm_tokens.push_enabled IS
  'Per-device push switch (D-017). True by default: registering a token IS the act of enabling push on that device. A re-registration must never reset this to true, or a device the user turned off would silently resume.';

-- Dispatch reads enabled tokens per user on every push, so keep that path on
-- an index rather than filtering the user''s whole token set in memory.
CREATE INDEX IF NOT EXISTS idx_fcm_tokens_user_enabled
  ON fcm_tokens(user_id)
  WHERE push_enabled;

-- Backfill: every EXISTING token belongs to a user whose account-level flag
-- was the real gate, so carry that decision onto their devices rather than
-- assuming true. A user who had push off keeps it off everywhere; a user who
-- had it on keeps it on everywhere. Both match what they last saw.
UPDATE fcm_tokens t
SET push_enabled = COALESCE(p.push_enabled, false)
FROM notification_prefs p
WHERE p.user_id = t.user_id;

-- A token whose user has no prefs row at all never had push dispatched to it
-- (dispatch required prefs.push_enabled, and the default is false), so it must
-- not start receiving push now.
UPDATE fcm_tokens t
SET push_enabled = false
WHERE NOT EXISTS (
  SELECT 1 FROM notification_prefs p WHERE p.user_id = t.user_id
);

ALTER TABLE fcm_tokens OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON fcm_tokens TO db_app;
