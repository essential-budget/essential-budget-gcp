-- ============================================================================
-- FIX UUID GENERATION AND RLS PERMISSIONS
-- ============================================================================
-- Problem: INSERT statements failing with:
--   1. "null value in column 'id' violates not-null constraint"
--      - Cause: App user lacks EXECUTE on gen_random_uuid() (in pg_catalog, not public)
--   2. "new row violates row-level security policy for table 'frontend_errors'"
--      - Cause: App user not a member of db_owner, so RLS applies
-- ============================================================================

-- 1. Grant EXECUTE on gen_random_uuid() to app user
-- This function is in pg_catalog (built-in), not public schema, so
-- "GRANT ALL ON ALL FUNCTIONS IN SCHEMA public" doesn't cover it.
-- Without this, DEFAULT gen_random_uuid() silently returns NULL.
GRANT EXECUTE ON FUNCTION pg_catalog.gen_random_uuid() TO "your-firebase-app@appspot";

-- 2. Make app user a member of db_owner group
-- This allows the app user to bypass RLS on tables owned by db_owner,
-- since table owners bypass RLS by default in PostgreSQL.
GRANT db_owner TO "your-firebase-app@appspot";

-- 3. Grant db_owner EXECUTE on gen_random_uuid() as well (for future-proofing)
GRANT EXECUTE ON FUNCTION pg_catalog.gen_random_uuid() TO db_owner;
