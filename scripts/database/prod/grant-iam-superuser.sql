-- IAM Database Setup for Cloud SQL
--
-- This script configures IAM authentication for the production database.
-- It must be run in multiple steps by different users due to Cloud SQL limitations.
--
-- Architecture:
-- - owner@example.com: Primary owner of all database objects (can run migrations)
-- - 000000000000-compute@developer: Cloud Build SA (inherits owner@example.com for migrations)
-- - your-firebase-app@appspot: Backend SA (DML only for runtime)
--
-- Prerequisites:
-- - All IAM users must be created in Cloud SQL first via gcloud sql users create
-- - These users exist: owner@example.com, owner@example.com, 000000000000-compute@developer, your-firebase-app@appspot

-- ============================================================================
-- STEP 1: Run as POSTGRES user
-- ============================================================================
-- The postgres user grants cloudsqlsuperuser role and schema permissions

GRANT cloudsqlsuperuser TO "owner@example.com";
GRANT cloudsqlsuperuser TO "owner@example.com";
GRANT cloudsqlsuperuser TO "000000000000-compute@developer";  -- Cloud Build SA

-- Grant CREATE on schema public (required for PostgreSQL 15+)
GRANT CREATE ON SCHEMA public TO "owner@example.com";
GRANT CREATE ON SCHEMA public TO "owner@example.com";
GRANT CREATE ON SCHEMA public TO "000000000000-compute@developer";

-- Grant Cloud Build SA the owner@example.com role (so it can run migrations)
GRANT "owner@example.com" TO "000000000000-compute@developer";

-- ============================================================================
-- STEP 2: Run as CURRENT OWNER (whoever owns tables/views/functions)
-- ============================================================================
-- Transfer ALL objects to owner@example.com. Run as the current owner.
-- If you don't know the current owner, check with:
--   SELECT DISTINCT tableowner FROM pg_tables WHERE schemaname = 'public';
--   SELECT DISTINCT viewowner FROM pg_views WHERE schemaname = 'public';

-- First, grant owner@example.com role to current user (needed to transfer ownership)
-- GRANT "owner@example.com" TO "current_owner";  -- Run as postgres if needed

-- Transfer all tables
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    LOOP
        EXECUTE format('ALTER TABLE public.%I OWNER TO "owner@example.com"', r.tablename);
    END LOOP;
END $$;

-- Transfer all views
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT viewname FROM pg_views WHERE schemaname = 'public'
    LOOP
        EXECUTE format('ALTER VIEW public.%I OWNER TO "owner@example.com"', r.viewname);
    END LOOP;
END $$;

-- Transfer all functions
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT p.proname, pg_get_function_identity_arguments(p.oid) as args
             FROM pg_proc p
             JOIN pg_namespace n ON p.pronamespace = n.oid
             WHERE n.nspname = 'public' AND p.prokind = 'f'
    LOOP
        EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO "owner@example.com"', r.proname, r.args);
    END LOOP;
END $$;

-- Transfer all procedures
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT p.proname, pg_get_function_identity_arguments(p.oid) as args
             FROM pg_proc p
             JOIN pg_namespace n ON p.pronamespace = n.oid
             WHERE n.nspname = 'public' AND p.prokind = 'p'
    LOOP
        EXECUTE format('ALTER PROCEDURE public.%I(%s) OWNER TO "owner@example.com"', r.proname, r.args);
    END LOOP;
END $$;

-- Transfer all sequences
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT sequencename FROM pg_sequences WHERE schemaname = 'public'
    LOOP
        EXECUTE format('ALTER SEQUENCE public.%I OWNER TO "owner@example.com"', r.sequencename);
    END LOOP;
END $$;

-- Transfer database ownership (run as current database owner)
-- ALTER DATABASE "my-eb-app" OWNER TO "owner@example.com";

-- ============================================================================
-- STEP 3: Run as owner@example.com (the new owner)
-- ============================================================================
-- Grant backend SA DML privileges for runtime operations

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "your-firebase-app@appspot";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "your-firebase-app@appspot";
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "your-firebase-app@appspot";

-- Default privileges for future objects
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "your-firebase-app@appspot";
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO "your-firebase-app@appspot";
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    GRANT EXECUTE ON FUNCTIONS TO "your-firebase-app@appspot";

-- ============================================================================
-- VERIFICATION (run as any user)
-- ============================================================================

-- Check role memberships
SELECT r.rolname, r.rolsuper, r.rolinherit,
       ARRAY(SELECT b.rolname FROM pg_catalog.pg_roles b
             WHERE b.oid = ANY(ARRAY(SELECT member FROM pg_auth_members WHERE roleid = r.oid))) as member_of
FROM pg_catalog.pg_roles r
WHERE r.rolname IN ('owner@example.com', 'owner@example.com', '000000000000-compute@developer', 'your-firebase-app@appspot')
ORDER BY r.rolname;

-- Check table ownership (should all be owner@example.com)
SELECT tablename, tableowner
FROM pg_tables
WHERE schemaname = 'public' AND tableowner != 'owner@example.com';

-- Check view ownership (should all be owner@example.com)
SELECT viewname, viewowner
FROM pg_views
WHERE schemaname = 'public' AND viewowner != 'owner@example.com';

-- ============================================================================
-- WARNINGS
-- ============================================================================
--
-- NEVER use DROP OWNED BY CASCADE without checking what it will drop first!
-- This command can drop custom types, which cascades to drop columns that use them.
--
-- To safely delete a user that owns objects:
-- 1. Transfer all ownership to another user first (see STEP 2)
-- 2. Revoke all default privileges set by that user
-- 3. Revoke all role memberships
-- 4. Then use: gcloud sql users delete USERNAME --instance=INSTANCE
--
-- If DROP OWNED BY is needed, ALWAYS check for custom types first:
--   SELECT typname, typowner::regrole FROM pg_type WHERE typnamespace = 'public'::regnamespace;
