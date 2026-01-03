-- Migration: Remove notification type constraint
--
-- The CHECK constraint on notification types adds maintenance burden without
-- providing real value:
-- - Zod schemas already validate notification types at the application layer
-- - Every new notification type required a migration
-- - Failure mode was 500 errors instead of graceful handling
-- - These are internal system values, not user input
--
-- The Zod NotificationTypeSchema in packages/shared is now the single source
-- of truth for valid notification types.

ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
