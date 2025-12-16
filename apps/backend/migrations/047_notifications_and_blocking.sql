-- ============================================================================
-- NOTIFICATIONS AND USER BLOCKING MIGRATION
-- ============================================================================
-- This migration adds:
-- - notifications table (stores user notifications, max 100 per user)
-- - blocked_users table (prevents future invites from blocked users)
-- - flagged_budgets table (reports for admin review)
-- - budget_update_notifications table (throttle tracking)
-- - profile_visible column on users table
-- - rejected_at column on budget_access table

-- ============================================================================
-- NOTIFICATIONS TABLE
-- ============================================================================

CREATE TABLE notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN (
    'budget_invite', 'budget_updated', 'access_changed',
    'budget_deleted', 'theme_published', 'icon_set_published', 'system'
  )),
  data JSONB NOT NULL DEFAULT '{}',
  read_at TIMESTAMPTZ,
  actioned_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE notifications IS
  'User notifications. Auto-pruned to keep last 100 per user.';
COMMENT ON COLUMN notifications.type IS
  'Notification type: budget_invite, budget_updated, access_changed, budget_deleted, theme_published, icon_set_published, system';
COMMENT ON COLUMN notifications.data IS
  'Type-specific data as JSON (e.g., budgetId, inviterUsername)';
COMMENT ON COLUMN notifications.read_at IS
  'When notification was marked as read (null = unread)';
COMMENT ON COLUMN notifications.actioned_at IS
  'When user took action (accept/decline invite, etc.)';

CREATE INDEX idx_notifications_user_unread
  ON notifications(user_id, created_at DESC)
  WHERE read_at IS NULL;
CREATE INDEX idx_notifications_user_created
  ON notifications(user_id, created_at DESC);

ALTER TABLE notifications OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON notifications TO db_app;

-- Function to prune old notifications (keep last 100 per user)
CREATE OR REPLACE FUNCTION fn_prune_old_notifications()
RETURNS TRIGGER AS $$
BEGIN
  DELETE FROM notifications
  WHERE id IN (
    SELECT id FROM notifications
    WHERE user_id = NEW.user_id
    ORDER BY created_at DESC
    OFFSET 100
  );
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_prune_old_notifications() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_prune_old_notifications() TO db_app;

CREATE TRIGGER trigger_prune_notifications
AFTER INSERT ON notifications
FOR EACH ROW EXECUTE FUNCTION fn_prune_old_notifications();

-- ============================================================================
-- BLOCKED USERS TABLE
-- ============================================================================

CREATE TABLE blocked_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT CHECK (reason IN ('declined_invite', 'flagged_budget', 'manual')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_block UNIQUE (user_id, blocked_user_id),
  CONSTRAINT no_self_block CHECK (user_id != blocked_user_id)
);

COMMENT ON TABLE blocked_users IS
  'Tracks user blocking relationships. Blocked users cannot send invites to the blocker.';
COMMENT ON COLUMN blocked_users.reason IS
  'Why block was created: declined_invite, flagged_budget, or manual';

CREATE INDEX idx_blocked_users_user_id ON blocked_users(user_id);
CREATE INDEX idx_blocked_users_blocked_id ON blocked_users(blocked_user_id);

ALTER TABLE blocked_users OWNER TO db_owner;
GRANT SELECT, INSERT, DELETE ON blocked_users TO db_app;

-- Function to check if user is blocked
CREATE OR REPLACE FUNCTION fn_is_user_blocked(
  p_user_id UUID,
  p_potential_blocker_id UUID
)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM blocked_users
    WHERE user_id = p_potential_blocker_id
      AND blocked_user_id = p_user_id
  );
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_is_user_blocked(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_is_user_blocked(UUID, UUID) TO db_app;

-- ============================================================================
-- FLAGGED BUDGETS TABLE
-- ============================================================================

CREATE TABLE flagged_budgets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  budget_owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN (
    'spam', 'harassment', 'illegal_activity',
    'impersonation', 'malicious_content', 'other'
  )),
  comment TEXT CHECK (char_length(comment) <= 1000),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'reviewed', 'action_taken', 'dismissed'
  )),
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  admin_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_flag UNIQUE (reporter_user_id, budget_id)
);

COMMENT ON TABLE flagged_budgets IS
  'Budget flag reports for admin review. Each user can flag a budget once.';
COMMENT ON COLUMN flagged_budgets.reason IS
  'Flag reason: spam, harassment, illegal_activity, impersonation, malicious_content, other';
COMMENT ON COLUMN flagged_budgets.comment IS
  'User-provided explanation (required for "other" reason, max 1000 chars)';
COMMENT ON COLUMN flagged_budgets.status IS
  'Review status: pending, reviewed, action_taken, dismissed';
COMMENT ON COLUMN flagged_budgets.reviewed_by IS
  'Admin email who reviewed the flag';

CREATE INDEX idx_flagged_budgets_status ON flagged_budgets(status, created_at DESC);
CREATE INDEX idx_flagged_budgets_owner ON flagged_budgets(budget_owner_user_id);

ALTER TABLE flagged_budgets OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE ON flagged_budgets TO db_app;

-- ============================================================================
-- BUDGET UPDATE NOTIFICATIONS THROTTLE TABLE
-- ============================================================================

CREATE TABLE budget_update_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id UUID NOT NULL REFERENCES budgets(id) ON DELETE CASCADE,
  notified_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_notified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT unique_budget_user_notification UNIQUE (budget_id, notified_user_id)
);

COMMENT ON TABLE budget_update_notifications IS
  'Tracks last notification time per budget/user to throttle update notifications (60 min window).';

CREATE INDEX idx_budget_update_notifications_lookup
  ON budget_update_notifications(budget_id, notified_user_id);

ALTER TABLE budget_update_notifications OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON budget_update_notifications TO db_app;

-- Function to check throttle and update timestamp
CREATE OR REPLACE FUNCTION fn_should_notify_budget_update(
  p_budget_id UUID,
  p_user_id UUID,
  p_throttle_minutes INTEGER DEFAULT 60
)
RETURNS BOOLEAN AS $$
DECLARE
  v_last_notified TIMESTAMPTZ;
BEGIN
  SELECT last_notified_at INTO v_last_notified
  FROM budget_update_notifications
  WHERE budget_id = p_budget_id AND notified_user_id = p_user_id;

  IF v_last_notified IS NULL THEN
    INSERT INTO budget_update_notifications (budget_id, notified_user_id)
    VALUES (p_budget_id, p_user_id)
    ON CONFLICT (budget_id, notified_user_id) DO NOTHING;
    RETURN true;
  END IF;

  IF v_last_notified < NOW() - (p_throttle_minutes || ' minutes')::INTERVAL THEN
    UPDATE budget_update_notifications
    SET last_notified_at = NOW()
    WHERE budget_id = p_budget_id AND notified_user_id = p_user_id;
    RETURN true;
  END IF;

  RETURN false;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_should_notify_budget_update(UUID, UUID, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_should_notify_budget_update(UUID, UUID, INTEGER) TO db_app;

-- ============================================================================
-- USERS TABLE MODIFICATIONS
-- ============================================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_visible BOOLEAN DEFAULT true;

COMMENT ON COLUMN users.profile_visible IS
  'When false, public profile URL returns "user not found" message';

-- Update v_users view to include profile_visible as vis
DROP VIEW IF EXISTS v_users;

CREATE VIEW v_users AS
SELECT
  u.id AS id,
  u.firebase_uid AS firebase_uid,
  u.email AS eml,
  u.display_name AS nm,
  u.username AS un,
  u.bio AS bio,
  u.avatar_url AS avatar,
  u.photo_url AS photo_url,
  u.provider AS prv,
  u.locale AS loc,
  u.profile_visible AS vis,
  u.last_login AS "in",
  u.created_at AS up,
  u.signup_country AS signup_country,
  u.signup_ip_address AS signup_ip_address,
  u.attested_us_resident AS attested_us_resident
FROM users u;

ALTER VIEW v_users OWNER TO db_owner;
GRANT SELECT ON v_users TO db_app;

-- ============================================================================
-- BUDGET ACCESS TABLE MODIFICATIONS
-- ============================================================================

ALTER TABLE budget_access ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;

COMMENT ON COLUMN budget_access.rejected_at IS
  'When user declined the invite (null = pending or accepted)';

CREATE INDEX IF NOT EXISTS idx_budget_access_pending
  ON budget_access(shared_with_user_id, created_at DESC)
  WHERE accepted_at IS NULL AND rejected_at IS NULL;

-- ============================================================================
-- HELPER FUNCTIONS
-- ============================================================================

-- Create a notification for a user
CREATE OR REPLACE FUNCTION fn_create_notification(
  p_user_id UUID,
  p_type TEXT,
  p_data JSONB
)
RETURNS UUID AS $$
DECLARE
  v_notification_id UUID;
BEGIN
  INSERT INTO notifications (user_id, type, data)
  VALUES (p_user_id, p_type, p_data)
  RETURNING id INTO v_notification_id;

  RETURN v_notification_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_create_notification(UUID, TEXT, JSONB) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_create_notification(UUID, TEXT, JSONB) TO db_app;

-- ============================================================================
-- UPDATE fn_update_user_profile TO INCLUDE PROFILE VISIBILITY
-- ============================================================================

-- Drop the old function signature (3 params) to allow re-creation with 4 params
DROP FUNCTION IF EXISTS fn_update_user_profile(UUID, TEXT, TEXT);

CREATE OR REPLACE FUNCTION fn_update_user_profile(
  p_user_id UUID,
  p_username TEXT DEFAULT NULL,
  p_bio TEXT DEFAULT NULL,
  p_profile_visible BOOLEAN DEFAULT NULL
)
RETURNS void AS $$
BEGIN
  -- Validate bio length
  IF p_bio IS NOT NULL AND char_length(p_bio) > 500 THEN
    RAISE EXCEPTION 'Bio must be 500 characters or less';
  END IF;

  -- Update user profile
  UPDATE users
  SET
    username = COALESCE(p_username, username),
    bio = COALESCE(p_bio, bio),
    profile_visible = COALESCE(p_profile_visible, profile_visible),
    updated_at = NOW()
  WHERE id = p_user_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_update_user_profile(UUID, TEXT, TEXT, BOOLEAN) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_update_user_profile(UUID, TEXT, TEXT, BOOLEAN) TO db_app;

COMMENT ON FUNCTION fn_update_user_profile IS
  'Update user profile fields (username, bio, profile_visible). Pass NULL to keep existing value.';
