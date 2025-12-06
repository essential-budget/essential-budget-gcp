-- Migration: 025_remove_rate_limit_objects.sql
-- Description: Remove unused rate limiting database objects
-- Reason: Rate limiting is handled by Cloud Armor at the infrastructure level.
--         These objects were planned for distributed rate limiting but were never used.
-- Created: 2025-12-06

-- =============================================================================
-- 1. ENSURE db_owner ROLE EXISTS AND CURRENT USER IS A MEMBER
-- =============================================================================
DO $$
BEGIN
  -- Create db_owner if it doesn't exist
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    CREATE ROLE db_owner NOLOGIN;
    RAISE NOTICE 'Created db_owner role';
  END IF;

  -- Grant db_owner to current user (so we can drop objects owned by db_owner)
  -- Skip if:
  --   1. Current user IS db_owner (can't grant a role to itself)
  --   2. Current user is already a member of db_owner
  IF current_user = 'db_owner' THEN
    RAISE NOTICE 'Current user IS db_owner, no grant needed';
  ELSIF EXISTS (
    SELECT 1 FROM pg_auth_members am
    JOIN pg_roles r ON am.roleid = r.oid
    JOIN pg_roles m ON am.member = m.oid
    WHERE r.rolname = 'db_owner' AND m.rolname = current_user
  ) THEN
    RAISE NOTICE 'User % is already a member of db_owner', current_user;
  ELSE
    EXECUTE format('GRANT db_owner TO %I', current_user);
    RAISE NOTICE 'Granted db_owner to %', current_user;
  END IF;
END $$;

-- =============================================================================
-- 2. TRANSFER OWNERSHIP TO db_owner (handles objects created before convention)
-- =============================================================================
DO $$
BEGIN
  -- Transfer function ownership (if it exists)
  IF EXISTS (SELECT FROM pg_proc WHERE proname = 'fn_cleanup_old_rate_limits') THEN
    BEGIN
      EXECUTE 'ALTER FUNCTION fn_cleanup_old_rate_limits() OWNER TO db_owner';
      RAISE NOTICE 'Transferred fn_cleanup_old_rate_limits ownership to db_owner';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not transfer fn_cleanup_old_rate_limits ownership';
    END;
  END IF;

  -- Transfer table ownership (if it exists)
  IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'rate_limit_log') THEN
    BEGIN
      EXECUTE 'ALTER TABLE rate_limit_log OWNER TO db_owner';
      RAISE NOTICE 'Transferred rate_limit_log ownership to db_owner';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not transfer rate_limit_log ownership';
    END;
  END IF;
END $$;

-- =============================================================================
-- 3. DROP FUNCTION (as db_owner member, we can drop what db_owner owns)
-- =============================================================================
DROP FUNCTION IF EXISTS fn_cleanup_old_rate_limits();

-- =============================================================================
-- 4. DROP INDEXES (will be dropped with table, but explicit for clarity)
-- =============================================================================
DROP INDEX IF EXISTS idx_rate_limit_user_operation;
DROP INDEX IF EXISTS idx_rate_limit_created_at;

-- =============================================================================
-- 5. DROP TABLE
-- =============================================================================
DROP TABLE IF EXISTS rate_limit_log CASCADE;
