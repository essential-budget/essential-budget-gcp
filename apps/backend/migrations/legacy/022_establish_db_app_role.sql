-- Migration: 022_establish_db_app_role.sql
-- Description: Establish db_app role for backend service account permissions
-- Created: 2025-12-04
--
-- This migration establishes a clean two-role permission model:
--   db_owner - Owns all objects, can CREATE/DROP/ALTER (for migrations)
--   db_app   - Runtime CRUD permissions (for service accounts)

-- =============================================================================
-- 1. CREATE db_app ROLE
-- =============================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_app') THEN
    CREATE ROLE db_app NOLOGIN;
    RAISE NOTICE 'Created db_app role';
  ELSE
    RAISE NOTICE 'db_app role already exists';
  END IF;
END $$;

-- =============================================================================
-- 2. GRANT db_app TO SERVICE ACCOUNT
-- =============================================================================
DO $$
BEGIN
  -- Production service account
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'your-firebase-app@appspot') THEN
    EXECUTE 'GRANT db_app TO "your-firebase-app@appspot"';
    RAISE NOTICE 'Granted db_app to your-firebase-app@appspot';
  END IF;
END $$;

-- =============================================================================
-- 3. GRANT SCHEMA USAGE
-- =============================================================================
GRANT USAGE ON SCHEMA public TO db_app;

-- =============================================================================
-- 4. GRANT PERMISSIONS ON EXISTING OBJECTS
-- =============================================================================
-- Tables: CRUD only (no TRUNCATE, REFERENCES, TRIGGER)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO db_app;

-- Sequences: Usage for auto-increment
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO db_app;

-- Functions: Execute
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO db_app;

-- =============================================================================
-- 5. SET DEFAULT PRIVILEGES FOR FUTURE OBJECTS
-- =============================================================================
-- When db_owner creates new objects, db_app automatically gets permissions

ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO db_app;

ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO db_app;

ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
  GRANT EXECUTE ON FUNCTIONS TO db_app;

-- =============================================================================
-- 6. ENSURE db_owner EXISTS AND HAS SCHEMA ACCESS
-- =============================================================================
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    CREATE ROLE db_owner NOLOGIN;
    RAISE NOTICE 'Created db_owner role';
  END IF;
END $$;

GRANT ALL ON SCHEMA public TO db_owner;

-- =============================================================================
-- 7. CLEANUP LEGACY db_migrations ROLE
-- =============================================================================
-- The db_migrations role was from an old strategy. Cloud Build SA now runs
-- migrations directly as a member of db_owner.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_migrations') THEN
    -- Revoke memberships first
    EXECUTE 'REVOKE db_migrations FROM "000000000000-compute@developer"';
    DROP ROLE db_migrations;
    RAISE NOTICE 'Dropped legacy db_migrations role';
  END IF;
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'Could not drop db_migrations: %', SQLERRM;
END $$;
