-- ============================================================================
-- FINAL FIX FOR FRONTEND_ERRORS RLS POLICY
-- ============================================================================
-- Problem: INSERT into frontend_errors fails with:
--   "new row violates row-level security policy for table 'frontend_errors'"
--
-- Root cause analysis:
--   Previous migrations (020, 027, 057) attempted to fix this but may have
--   failed silently due to permission issues or conditional logic.
--
-- Solution: Unconditionally recreate the INSERT policy for PUBLIC.
-- This is safe because:
--   1. The route requires authentication (requireAuth middleware)
--   2. The user_id is set by the backend, not user input
--   3. WITH CHECK (true) allows any authenticated insert
-- ============================================================================

-- Step 1: Drop ALL existing INSERT policies on frontend_errors
DO $$
DECLARE
  pol RECORD;
BEGIN
  FOR pol IN
    SELECT policyname
    FROM pg_policies
    WHERE tablename = 'frontend_errors'
      AND cmd = 'INSERT'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON frontend_errors', pol.policyname);
    RAISE NOTICE 'Dropped INSERT policy: %', pol.policyname;
  END LOOP;
END $$;

-- Step 2: Create a permissive INSERT policy for PUBLIC
-- (matches original migration 005_frontend_errors.sql)
DROP POLICY IF EXISTS frontend_errors_insert_all ON frontend_errors;
CREATE POLICY frontend_errors_insert_all
  ON frontend_errors
  FOR INSERT
  WITH CHECK (true);

-- Step 3: Ensure RLS is enabled
ALTER TABLE frontend_errors ENABLE ROW LEVEL SECURITY;

-- Step 4: Verify the INSERT policy was created
DO $$
DECLARE
  insert_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO insert_count
  FROM pg_policies
  WHERE tablename = 'frontend_errors' AND cmd = 'INSERT';

  RAISE NOTICE 'frontend_errors now has % INSERT policy(s)', insert_count;

  IF insert_count = 0 THEN
    RAISE EXCEPTION 'FATAL: No INSERT policy on frontend_errors after migration!';
  END IF;
END $$;

-- Step 5: Ensure the SELECT policy exists (for reading own errors)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM pg_policies
    WHERE tablename = 'frontend_errors'
      AND policyname = 'frontend_errors_select_own'
  ) THEN
    CREATE POLICY frontend_errors_select_own
      ON frontend_errors
      FOR SELECT
      USING (user_id = current_setting('app.current_user_id', TRUE)::UUID);
    RAISE NOTICE 'Created frontend_errors_select_own policy';
  ELSE
    RAISE NOTICE 'frontend_errors_select_own policy already exists';
  END IF;
END $$;

-- Step 6: Fix ownership and permissions (missing from original migration 005)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    ALTER TABLE frontend_errors OWNER TO db_owner;
    RAISE NOTICE 'Set frontend_errors owner to db_owner';
  END IF;

  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON frontend_errors TO db_app;
    RAISE NOTICE 'Granted CRUD on frontend_errors to db_app';
  END IF;
END $$;
