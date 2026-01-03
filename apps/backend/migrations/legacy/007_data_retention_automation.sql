-- Migration 007: Data Retention Automation
-- Add fields needed for automated data retention enforcement

-- Add deletion_warning_sent_at to users table for inactive account cleanup
ALTER TABLE users
ADD COLUMN IF NOT EXISTS deletion_warning_sent_at TIMESTAMPTZ;

-- Add index for efficient querying of inactive accounts
CREATE INDEX IF NOT EXISTS idx_users_inactive_deletion
ON users(last_login, deletion_warning_sent_at)
WHERE last_login IS NOT NULL;

-- Add comment explaining the field
COMMENT ON COLUMN users.deletion_warning_sent_at IS 'Timestamp when user was warned about account deletion due to 12+ months inactivity. Account will be deleted 30 days after this date if user does not log in.';

-- Add index on ai_usage.created_at for efficient cleanup
CREATE INDEX IF NOT EXISTS idx_ai_usage_created_at
ON ai_usage(created_at);
