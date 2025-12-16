-- Migration: Add access_revoked notification type
-- This adds the 'access_revoked' type to the notifications table constraint

-- Drop and recreate the check constraint with the new type
ALTER TABLE notifications DROP CONSTRAINT notifications_type_check;

ALTER TABLE notifications ADD CONSTRAINT notifications_type_check CHECK (
  type = ANY (ARRAY[
    'budget_invite'::text,
    'budget_updated'::text,
    'access_changed'::text,
    'access_revoked'::text,  -- NEW: Sent when user is removed from a shared budget
    'budget_deleted'::text,
    'theme_published'::text,
    'icon_set_published'::text,
    'system'::text
  ])
);
