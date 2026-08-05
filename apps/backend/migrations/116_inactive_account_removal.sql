-- ============================================================================
-- 116: Inactive-account removal: notice stamp + sign-in rescind
-- ============================================================================
-- Policy (Privacy Policy "Data Retention"): an account with no sign-in for
-- 12 months and no active subscription is removed, with a notice sent 30
-- days before. The notice is recorded here; the nightly job
-- (inactive-account-removal.job.ts) sends it (in-app notification + push)
-- and, once the stamp is older than the notice period and the account STILL
-- qualifies, removes the account through the same guarded flow as
-- self-deletion.
--
-- Signing in rescinds the notice. That rule lives inside
-- fn_update_user_login so it is atomic with the last_login update and holds
-- for every caller: a user who returns can never be removed on the strength
-- of an earlier notice.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS removal_notice_sent_at TIMESTAMPTZ;

COMMENT ON COLUMN users.removal_notice_sent_at IS
  'When the inactive-account removal notice was sent (in-app + push). NULL when no removal is pending; cleared by fn_update_user_login on sign-in. Removal is allowed only once this is older than the notice period and the account still qualifies.';

-- Partial index: the job scans for pending notices nightly; rows with a
-- NULL stamp are the healthy majority and are never scanned.
CREATE INDEX IF NOT EXISTS idx_users_removal_notice_sent_at
  ON users (removal_notice_sent_at)
  WHERE removal_notice_sent_at IS NOT NULL;

-- Existing function body (001) sets last_login, provider, updated_at.
-- Recreated with the rescind added.
CREATE OR REPLACE FUNCTION fn_update_user_login(
  p_user_id UUID,
  p_provider TEXT DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE users
  SET
    last_login = NOW(),
    provider = COALESCE(p_provider, provider),
    updated_at = NOW(),
    -- Signing in rescinds a pending inactive-account removal notice.
    removal_notice_sent_at = NULL
  WHERE id = p_user_id;
END;
$$;

ALTER FUNCTION fn_update_user_login(UUID, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_update_user_login(UUID, TEXT) TO db_app;
