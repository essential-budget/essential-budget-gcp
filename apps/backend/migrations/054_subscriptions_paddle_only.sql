-- Migration 054: Tighten subscriptions.source to 'paddle' only.
--
-- Native (Google Play / App Store) subscription sources were defined in the
-- original schema but never actually wired up; the app ships as a web/PWA
-- with Paddle as the sole billing provider. This migration:
--   1. Backfills any stray non-paddle source rows to 'paddle' (none expected
--      in production, but harmless if present).
--   2. Replaces the source constraint to allow only 'paddle'.

-- Backfill any historical rows that somehow ended up with a non-paddle source.
UPDATE subscriptions
SET source = 'paddle'
WHERE source IS NOT NULL AND source <> 'paddle';

-- Drop the old constraint that allowed google_play / app_store / paddle.
ALTER TABLE subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_source_check;

-- Add the new tighter constraint.
ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_source_check
  CHECK (source IS NULL OR source = 'paddle');
