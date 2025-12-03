-- ============================================================================
-- ESTABLISH DB_OWNER GROUP & FIX PERMISSIONS
-- ============================================================================
-- Strategy: Unify table ownership under a 'db_owner' group role.
-- 1. Create 'db_owner' role
-- 2. Make admins (owner@example.com) and migration runner (compute SA) members
-- 3. Transfer all existing objects to 'db_owner'
-- 4. Configure default privileges for future objects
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

-- 2. Grant Membership
-- Grant to migration runner (current user)
GRANT db_owner TO "000000000000-compute@developer";
-- Grant to admin user
GRANT db_owner TO "owner@example.com";

-- 3. Transfer Ownership of ALL objects to db_owner
-- This unifies ownership. The migration runner must have permission to do this.
-- It works because it owns its own tables, and inherits owner@example.com permissions.

-- Reassign objects owned by the runner
REASSIGN OWNED BY "000000000000-compute@developer" TO db_owner;

-- Reassign objects owned by admin
REASSIGN OWNED BY "owner@example.com" TO db_owner;

-- 4. Configure Default Privileges for the Group Role (Future-proofing)
-- If we execute 'SET ROLE db_owner', these defaults apply.
ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
GRANT ALL ON TABLES TO "your-firebase-app@appspot";

ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
GRANT ALL ON SEQUENCES TO "your-firebase-app@appspot";

ALTER DEFAULT PRIVILEGES FOR ROLE db_owner IN SCHEMA public
GRANT ALL ON FUNCTIONS TO "your-firebase-app@appspot";

-- 5. Configure Default Privileges for the Migration Runner (Current Context)
-- Since migrations run as this user by default, we must set defaults for it too.
-- This ensures that if it creates a table (owned by itself), the app gets access.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT ALL ON TABLES TO "your-firebase-app@appspot";

ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT ALL ON SEQUENCES TO "your-firebase-app@appspot";

ALTER DEFAULT PRIVILEGES IN SCHEMA public
GRANT ALL ON FUNCTIONS TO "your-firebase-app@appspot";

-- 6. Grant Access to Existing Objects (now owned by db_owner)
-- Since we transferred ownership, we must ensure the app user has access.
GRANT ALL ON ALL TABLES IN SCHEMA public TO "your-firebase-app@appspot";
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO "your-firebase-app@appspot";
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO "your-firebase-app@appspot";

-- 7. Ensure db_owner has full control (just in case)
GRANT ALL ON SCHEMA public TO db_owner;