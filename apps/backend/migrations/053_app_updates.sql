-- ============================================================================
-- APP UPDATES TABLE
-- ============================================================================
-- Stores one row per app version deployment.
-- Instead of inserting a notification for every user, we insert once here
-- and merge with user notifications at query time.

-- ============================================================================
-- APP_UPDATES TABLE
-- ============================================================================

CREATE TABLE app_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version VARCHAR(20) NOT NULL UNIQUE,
  release_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE app_updates IS
  'One row per app version deployment. Merged with user notifications at query time.';
COMMENT ON COLUMN app_updates.version IS
  'Semantic version string (e.g., 1.2.3)';
COMMENT ON COLUMN app_updates.release_notes IS
  'Optional release notes or changelog for this version';

CREATE INDEX idx_app_updates_version ON app_updates(version);
CREATE INDEX idx_app_updates_created ON app_updates(created_at DESC);

ALTER TABLE app_updates OWNER TO db_owner;
GRANT SELECT, INSERT ON app_updates TO db_app;

-- ============================================================================
-- USER_APP_UPDATE_DISMISSALS TABLE
-- ============================================================================
-- Tracks which users have dismissed which app update notifications.
-- A row here means the user acknowledged/dismissed the update notification.

CREATE TABLE user_app_update_dismissals (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  app_update_id UUID NOT NULL REFERENCES app_updates(id) ON DELETE CASCADE,
  dismissed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, app_update_id)
);

COMMENT ON TABLE user_app_update_dismissals IS
  'Tracks which users have dismissed app update notifications.';

CREATE INDEX idx_user_app_update_dismissals_user ON user_app_update_dismissals(user_id);

ALTER TABLE user_app_update_dismissals OWNER TO db_owner;
GRANT SELECT, INSERT, DELETE ON user_app_update_dismissals TO db_app;

-- ============================================================================
-- FUNCTION: Get pending app update for a user
-- ============================================================================
-- Returns the latest app update that:
-- 1. The user hasn't dismissed
-- 2. Was released after the user signed up
-- 3. Is newer than the user's current version (passed as parameter)
--
-- Returns NULL if no pending update exists.

CREATE OR REPLACE FUNCTION fn_get_pending_app_update(
  p_user_id UUID,
  p_current_version VARCHAR(20)
)
RETURNS TABLE (
  id UUID,
  version VARCHAR(20),
  release_notes TEXT,
  created_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT au.id, au.version, au.release_notes, au.created_at
  FROM app_updates au
  WHERE au.version != p_current_version
    -- Only show updates released after user signed up
    AND au.created_at > (SELECT u.created_at FROM users u WHERE u.id = p_user_id)
    -- Exclude dismissed updates
    AND NOT EXISTS (
      SELECT 1 FROM user_app_update_dismissals d
      WHERE d.user_id = p_user_id AND d.app_update_id = au.id
    )
  ORDER BY au.created_at DESC
  LIMIT 1;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_get_pending_app_update(UUID, VARCHAR) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_get_pending_app_update(UUID, VARCHAR) TO db_app;

COMMENT ON FUNCTION fn_get_pending_app_update IS
  'Returns the latest undismissed app update for a user, or NULL if none pending.';

-- ============================================================================
-- FUNCTION: Dismiss an app update notification
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_dismiss_app_update(
  p_user_id UUID,
  p_app_update_id UUID
)
RETURNS void AS $$
BEGIN
  INSERT INTO user_app_update_dismissals (user_id, app_update_id)
  VALUES (p_user_id, p_app_update_id)
  ON CONFLICT (user_id, app_update_id) DO NOTHING;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_dismiss_app_update(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_dismiss_app_update(UUID, UUID) TO db_app;

COMMENT ON FUNCTION fn_dismiss_app_update IS
  'Mark an app update as dismissed for a user. Idempotent.';

-- ============================================================================
-- FUNCTION: Register a new app version (called by CI/CD)
-- ============================================================================

CREATE OR REPLACE FUNCTION fn_register_app_version(
  p_version VARCHAR(20),
  p_release_notes TEXT DEFAULT NULL
)
RETURNS UUID AS $$
DECLARE
  v_id UUID;
BEGIN
  INSERT INTO app_updates (version, release_notes)
  VALUES (p_version, p_release_notes)
  ON CONFLICT (version) DO UPDATE SET
    release_notes = COALESCE(EXCLUDED.release_notes, app_updates.release_notes)
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_register_app_version(VARCHAR, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_register_app_version(VARCHAR, TEXT) TO db_app;

COMMENT ON FUNCTION fn_register_app_version IS
  'Register a new app version. Idempotent - updates release_notes if version exists.';
