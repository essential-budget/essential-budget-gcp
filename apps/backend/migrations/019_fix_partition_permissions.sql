-- ============================================================================
-- ESTABLISH DB_OWNER GROUP & FIX PERMISSIONS
-- ============================================================================
-- Strategy: Unify table ownership under a 'db_owner' group role.
-- 1. Create 'db_owner' role
-- 2. Make admins (owner@example.com) and migration runner (compute SA) members
-- 3. Transfer all existing objects to 'db_owner'
-- 4. Configure default privileges for future objects
--
-- NOTE: This migration is environment-aware. In local development, the
-- production IAM users don't exist, so we skip user-specific operations.
-- ============================================================================

-- 1. Create the Group Role (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'db_owner') THEN
    CREATE ROLE db_owner NOLOGIN;
  END IF;
END
$$;

-- Grant schema permissions (REQUIRED before reassigning ownership)
GRANT ALL ON SCHEMA public TO db_owner;

-- 2. Grant Membership (only if roles exist)
DO $$
BEGIN
  -- Grant to migration runner (compute service account) if it exists
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '000000000000-compute@developer') THEN
    EXECUTE 'GRANT db_owner TO "000000000000-compute@developer"';
  END IF;

  -- Grant to admin user if it exists
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'owner@example.com') THEN
    EXECUTE 'GRANT db_owner TO "owner@example.com"';
  END IF;
END
$$;

-- 3. Transfer Ownership of ALL objects to db_owner (only if roles exist)
-- This unifies ownership. The migration runner must have permission to do this.
DO $$
BEGIN
  -- Reassign objects owned by the runner if it exists
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '000000000000-compute@developer') THEN
    REASSIGN OWNED BY "000000000000-compute@developer" TO db_owner;
  END IF;

  -- Reassign objects owned by admin if it exists
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'owner@example.com') THEN
    REASSIGN OWNED BY "owner@example.com" TO db_owner;
  END IF;
END
$$;

-- 4-6. Configure Default Privileges (only if app user exists)
-- In production: Grant to Cloud Run service account
-- In local: Skip (current user already owns everything)
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'your-firebase-app@appspot') THEN
    -- 4. Configure Default Privileges for the Group Role (Future-proofing)
    ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
    GRANT ALL ON TABLES TO "your-firebase-app@appspot";

    ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
    GRANT ALL ON SEQUENCES TO "your-firebase-app@appspot";

    ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
    GRANT ALL ON FUNCTIONS TO "your-firebase-app@appspot";

    -- 5. Configure Default Privileges for the Migration Runner (Current Context)
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT ALL ON TABLES TO "your-firebase-app@appspot";

    ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT ALL ON SEQUENCES TO "your-firebase-app@appspot";

    ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT ALL ON FUNCTIONS TO "your-firebase-app@appspot";

    -- 6. Grant Access to Existing Objects (now owned by db_owner)
    GRANT ALL ON ALL TABLES IN SCHEMA public TO "your-firebase-app@appspot";
    GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO "your-firebase-app@appspot";
    GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO "your-firebase-app@appspot";
  END IF;
END
$$;

-- 7. Ensure db_owner has full control (just in case)
GRANT ALL ON SCHEMA public TO db_owner;
