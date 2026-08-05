-- ============================================================================
-- 114: Consent records survive account deletion (D-012)
-- ============================================================================
-- ugc_consent_log.user_id cascaded on user deletion, so deleting an account
-- destroyed the only evidence that the user had accepted the Community
-- Content notice, while the delete dialog once claimed the record was kept.
-- Owner decision (2026-07-29): the consent record is KEPT on account
-- deletion, retaining only what is legally necessary: the consent action
-- (the row itself), its timestamp, and the email address identifying who
-- consented. Everything beyond that (IP address, user agent, correlation id)
-- is stripped from the retained rows by the deletion flow
-- (account-deletion.service.ts), and user_id detaches to NULL instead of
-- cascading.

-- The identity the row keeps after the users row is gone. Stamped at write
-- time by the consent endpoint; the deletion flow backfills rows written
-- before this column existed.
ALTER TABLE ugc_consent_log
  ADD COLUMN IF NOT EXISTS email text;

COMMENT ON COLUMN ugc_consent_log.email IS
  'Email of the user who accepted the consent, stamped at acceptance. Identifies the consent record after account deletion detaches user_id (D-012).';

-- user_id must survive the users row's deletion.
ALTER TABLE ugc_consent_log
  ALTER COLUMN user_id DROP NOT NULL;

ALTER TABLE ugc_consent_log
  DROP CONSTRAINT IF EXISTS ugc_consent_log_user_id_fkey;

ALTER TABLE ugc_consent_log
  ADD CONSTRAINT ugc_consent_log_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN ugc_consent_log.user_id IS
  'User who accepted the consent. SET NULL on account deletion: the row survives as compliance evidence, identified by email (D-012).';

-- The deletion flow strips IP address (and the already-nullable user agent
-- and correlation id) from retained rows, so the column can no longer be
-- NOT NULL.
ALTER TABLE ugc_consent_log
  ALTER COLUMN ip_address DROP NOT NULL;

COMMENT ON TABLE ugc_consent_log IS
  'Permanent audit trail of UGC consent acceptance for Google Play compliance. Never auto-cleaned; survives account deletion with user_id detached and only action, timestamp, and email retained (D-012).';

-- Backfill: rows written before the email column existed carry no stamp.
-- Their user still exists (deleted users cascaded their rows away under the
-- old FK), so the join fills every historical row.
UPDATE ugc_consent_log ucl
SET email = u.email
FROM users u
WHERE ucl.user_id = u.id
  AND ucl.email IS NULL;

-- The deletion flow UPDATEs this table at runtime (stamp email, strip the
-- rest); the consent endpoint INSERTs. Grants are idempotent.
GRANT SELECT, INSERT, UPDATE ON ugc_consent_log TO db_app;
