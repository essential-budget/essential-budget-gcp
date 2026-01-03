-- ============================================================================
-- FIX FRONTEND_ERRORS RLS POLICY
-- ============================================================================
-- Problem: INSERT statements failing with:
--   "new row violates row-level security policy for table 'frontend_errors'"
--
-- Root cause: The original policy (frontend_errors_insert_backend) was created
-- without specifying a role, so it applies to PUBLIC. When the service account
-- connects, it doesn't match the policy because RLS requires explicit role grants.
--
-- Solution: Create an INSERT policy explicitly for db_app role (which includes
-- the service account via "GRANT db_app TO service_account").
--
-- NOTE: This migration is environment-aware. In local development, the user
-- may not own the table, so we wrap operations in exception handlers.
-- ============================================================================

DO $$
BEGIN
  -- 1. Drop any existing INSERT policies that might conflict
  DROP POLICY IF EXISTS frontend_errors_insert_backend ON frontend_errors;
  DROP POLICY IF EXISTS frontend_errors_insert_app_user ON frontend_errors;
  DROP POLICY IF EXISTS frontend_errors_insert_migration_runner ON frontend_errors;

  -- 2. Create INSERT policy for db_app role (production)
  -- This allows any member of db_app (including service accounts) to insert
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    IF NOT EXISTS (
      SELECT FROM pg_policies
      WHERE tablename = 'frontend_errors'
      AND policyname = 'frontend_errors_insert_db_app'
    ) THEN
      CREATE POLICY frontend_errors_insert_db_app
        ON frontend_errors
        FOR INSERT
        TO db_app
        WITH CHECK (true);

      RAISE NOTICE 'Created frontend_errors_insert_db_app policy for db_app role';
    ELSE
      RAISE NOTICE 'Policy frontend_errors_insert_db_app already exists';
    END IF;
  ELSE
    -- Local development: db_app role doesn't exist
    -- Create a permissive policy for PUBLIC instead
    IF NOT EXISTS (
      SELECT FROM pg_policies
      WHERE tablename = 'frontend_errors'
      AND policyname = 'frontend_errors_insert_public'
    ) THEN
      CREATE POLICY frontend_errors_insert_public
        ON frontend_errors
        FOR INSERT
        TO PUBLIC
        WITH CHECK (true);

      RAISE NOTICE 'Created frontend_errors_insert_public policy for local development';
    ELSE
      RAISE NOTICE 'Policy frontend_errors_insert_public already exists';
    END IF;
  END IF;

EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping RLS policy changes - insufficient privileges (run as table owner)';
END $$;
