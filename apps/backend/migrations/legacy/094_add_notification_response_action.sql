-- ============================================================================
-- ADD RESPONSE_ACTION TO NOTIFICATIONS
-- ============================================================================
-- Stores the specific action taken when responding to actionable notifications
-- (e.g., budget invites). This allows the UI to show what the user chose
-- instead of a generic "Responded" message.

ALTER TABLE notifications
ADD COLUMN IF NOT EXISTS response_action TEXT
CHECK (response_action IN ('accepted', 'declined', 'declined_blocked'));

COMMENT ON COLUMN notifications.response_action IS
  'The specific action taken: accepted, declined, or declined_blocked (declined + blocked user)';
