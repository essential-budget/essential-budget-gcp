-- Test migration to verify Cloud Build IAM-authenticated migrations work
-- This migration is intentionally a no-op and can be safely deleted after verification

-- Add a comment to the migrations table (harmless operation)
COMMENT ON TABLE migrations IS 'Tracks executed database migrations. Last verified: Cloud Build IAM auth working.';

-- Verify we have proper permissions by doing a harmless SELECT
DO $$
BEGIN
  RAISE NOTICE 'Cloud Build migration test successful at %', NOW();
END $$;
