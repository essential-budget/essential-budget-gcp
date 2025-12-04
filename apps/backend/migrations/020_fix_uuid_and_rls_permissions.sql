-- ============================================================================
-- FIX UUID GENERATION AND RLS PERMISSIONS
-- ============================================================================
-- Problem: INSERT statements failing with:
--   1. "null value in column 'id' violates not-null constraint"
--      - Root cause: DEFAULT gen_random_uuid() was lost on id columns
--        (possibly during ownership changes in migration 019)
--   2. "new row violates row-level security policy for table 'frontend_errors'"
--      - Cause: RLS INSERT policy needs to explicitly allow the app user
--
-- NOTE: This migration is environment-aware. In local development, the
-- production IAM users don't exist, so we skip user-specific operations.
-- The ALTER TABLE statements only run if the default is missing.
--
-- Applied manually on 2025-12-03 via Cloud SQL Studio (production)
-- ============================================================================

-- 1. Grant EXECUTE on gen_random_uuid() (only if roles exist)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'your-firebase-app@appspot') THEN
    GRANT EXECUTE ON FUNCTION pg_catalog.gen_random_uuid() TO "your-firebase-app@appspot";
  END IF;

  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'db_owner') THEN
    GRANT EXECUTE ON FUNCTION pg_catalog.gen_random_uuid() TO db_owner;
  END IF;
END
$$;

-- 2. Grant ALL functions in public schema to app user (covers extension functions)
-- Wrapped in exception handler because local dev may have functions owned by others
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'your-firebase-app@appspot') THEN
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "your-firebase-app@appspot";
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping GRANT ALL FUNCTIONS - insufficient privileges';
END
$$;

-- 3. CRITICAL: Restore DEFAULT gen_random_uuid() on id columns
-- Only alters tables where the default is missing (empty string in information_schema)
-- This handles the case where defaults were lost in production but exist locally
-- If permission denied (local dev with db_owner tables), silently skip
DO $$
DECLARE
  tables_to_fix TEXT[] := ARRAY[
    'accounts', 'items', 'categories', 'budgets', 'schedules', 'budget_access',
    'users', 'subscriptions', 'public_budget_users',
    'ai_messages', 'ai_sessions', 'ai_usage',
    'frontend_errors', 'transaction_hashes'
  ];
  tbl TEXT;
  current_default TEXT;
BEGIN
  FOREACH tbl IN ARRAY tables_to_fix
  LOOP
    BEGIN
      -- Check if default is missing or empty
      SELECT column_default INTO current_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = tbl
        AND column_name = 'id';

      IF current_default IS NULL OR current_default = '' THEN
        EXECUTE format('ALTER TABLE %I ALTER COLUMN id SET DEFAULT gen_random_uuid()', tbl);
        RAISE NOTICE 'Set default for %.id', tbl;
      END IF;
    EXCEPTION
      WHEN insufficient_privilege THEN
        RAISE NOTICE 'Skipping %.id - insufficient privileges (run as table owner)', tbl;
    END;
  END LOOP;
END
$$;

-- 4. Fix RLS policy for frontend_errors table (only if roles exist)
-- Wrapped in exception handler for local dev where user may not own table
DO $$
BEGIN
  -- Drop old policy if it exists
  DROP POLICY IF EXISTS frontend_errors_insert_backend ON frontend_errors;

  -- Create policy for app user (production)
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'your-firebase-app@appspot') THEN
    IF NOT EXISTS (
      SELECT FROM pg_policies
      WHERE tablename = 'frontend_errors'
      AND policyname = 'frontend_errors_insert_app_user'
    ) THEN
      CREATE POLICY frontend_errors_insert_app_user
        ON frontend_errors
        FOR INSERT
        TO "your-firebase-app@appspot"
        WITH CHECK (true);
    END IF;
  END IF;

  -- Create policy for migration runner (production)
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '000000000000-compute@developer') THEN
    IF NOT EXISTS (
      SELECT FROM pg_policies
      WHERE tablename = 'frontend_errors'
      AND policyname = 'frontend_errors_insert_migration_runner'
    ) THEN
      CREATE POLICY frontend_errors_insert_migration_runner
        ON frontend_errors
        FOR INSERT
        TO "000000000000-compute@developer"
        WITH CHECK (true);
    END IF;
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping RLS policy changes - insufficient privileges (run as table owner)';
END
$$;
