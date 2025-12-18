-- ============================================================================
-- DEFINITIVE FIX FOR FRONTEND_ERRORS RLS POLICY
-- ============================================================================
-- Problem: INSERT into frontend_errors fails with:
--   "new row violates row-level security policy for table 'frontend_errors'"
--
-- Root cause: Previous migrations (020, 027) attempted to fix this but used
-- conditional logic and exception handlers that silently skipped. The result
-- is that no working INSERT policy exists for the db_app role.
--
-- Solution: This migration unconditionally drops ALL INSERT policies and
-- creates fresh ones for both db_app (production) and PUBLIC (local dev).
-- ============================================================================

-- Step 1: Drop ALL existing INSERT policies on frontend_errors
-- Use a dynamic approach to catch any policy name
DO $$
DECLARE
  pol RECORD;
BEGIN
  -- Find and drop all INSERT policies on frontend_errors
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE tablename = 'frontend_errors'
      AND cmd = 'INSERT'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON frontend_errors', pol.policyname);
    RAISE NOTICE 'Dropped policy: %', pol.policyname;
  END LOOP;
END $$;

-- Step 2: Create INSERT policy for db_app role (production)
-- This allows all members of db_app (including service accounts) to insert
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    CREATE POLICY frontend_errors_insert_db_app
      ON frontend_errors
      FOR INSERT
      TO db_app
      WITH CHECK (true);
    RAISE NOTICE 'Created frontend_errors_insert_db_app policy';
  ELSE
    -- Local development: db_app role doesn't exist
    -- Create a permissive policy for PUBLIC
    CREATE POLICY frontend_errors_insert_public
      ON frontend_errors
      FOR INSERT
      TO PUBLIC
      WITH CHECK (true);
    RAISE NOTICE 'Created frontend_errors_insert_public policy (local dev)';
  END IF;
END $$;

-- Step 3: Verify the policy was created
DO $$
DECLARE
  policy_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO policy_count
  FROM pg_policies
  WHERE tablename = 'frontend_errors'
    AND cmd = 'INSERT';

  IF policy_count = 0 THEN
    RAISE EXCEPTION 'FATAL: No INSERT policy exists on frontend_errors after migration!';
  ELSE
    RAISE NOTICE 'SUCCESS: % INSERT policy(s) on frontend_errors', policy_count;
  END IF;
END $$;
