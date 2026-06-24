-- 080: Account-level receipt sharing settings (receipt Plan 2, Phase A;
-- decisions 7 + 8 + 10).
--
-- A SINGLE per-user "share my receipts" toggle, OFF by default and RETROACTIVE
-- when enabled. This is the opt-in that will feed Plan 2.5's community price
-- pool; the pool/contribution job is deferred, but the consent toggle + the
-- consent record ship now so a user's choice is captured the moment they make
-- it (and so the first-scan prompt has somewhere to write to).
--
-- Columns:
--   enabled         - current toggle state (false = not contributing).
--   decided_at      - the first explicit choice (Share OR Not now); NULL means
--                     the user has never been prompted, which drives the
--                     one-time first-scan consent prompt in the app.
--   enabled_at      - the last transition into enabled = true; Plan 2.5 uses it
--                     as the back-catalog snapshot point (aggregate-on-enable).
--   consent_version - the consent terms version under which the current state
--                     was set, for future re-confirmation.
--
-- No FK to receipts: this is account-level, not per-receipt. The row is the
-- user's own (RLS by user_id from the authenticated context, like
-- notification_prefs).

CREATE TABLE IF NOT EXISTS receipt_share_settings (
    user_id uuid NOT NULL PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    enabled boolean NOT NULL DEFAULT false,
    decided_at timestamptz,
    enabled_at timestamptz,
    consent_version integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE receipt_share_settings OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON receipt_share_settings TO db_app;

-- Plan 2.5's contribution job will scan for currently-sharing users.
CREATE INDEX IF NOT EXISTS idx_receipt_share_settings_enabled
    ON receipt_share_settings (enabled) WHERE enabled = true;
