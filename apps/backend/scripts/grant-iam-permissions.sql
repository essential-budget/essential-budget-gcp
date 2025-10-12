-- ============================================================================
-- PRODUCTION IAM PERMISSIONS SETUP
-- ============================================================================
--
-- PURPOSE:
--   Grants Cloud Run IAM service account permissions to access Cloud SQL
--   database in production. Required for backend to connect to database.
--
-- WHEN TO RUN:
--   - Once during initial production database setup
--   - After creating new Cloud Run service with different service account
--   - NOT part of regular migrations (environment-specific setup)
--
-- HOW TO RUN:
--   Must be run as postgres superuser (not the application user):
--
--   gcloud sql connect my-eb-app-db --user=postgres --quiet
--   \i apps/backend/scripts/grant-iam-permissions.sql
--
-- WHY THIS IS NOT A MIGRATION:
--   1. Environment-specific - references production service account only
--   2. Infrastructure setup - one-time deployment configuration
--   3. Requires superuser privileges - migrations run as app user
--   4. Not portable - won't work in local dev or other environments
--
-- NOTES:
--   - Service account format: {project-id}@appspot
--   - FUNCTIONS grant covers both functions (fn_*) and procedures (sp_*)
--   - TABLES grant includes views (v_*)
--   - ALTER DEFAULT PRIVILEGES ensures future objects are also granted
--
-- ============================================================================

-- Grant connection to database
GRANT CONNECT ON DATABASE "my-eb-app" TO "your-firebase-app@appspot";

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO "your-firebase-app@appspot";

-- Grant all privileges on all existing objects
-- Note: In PostgreSQL, FUNCTIONS covers both functions (fn_*) and procedures (sp_*)
-- Views are included in TABLES grant
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO "your-firebase-app@appspot";
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO "your-firebase-app@appspot";
GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO "your-firebase-app@appspot";

-- Set default privileges for future objects
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO "your-firebase-app@appspot";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO "your-firebase-app@appspot";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON FUNCTIONS TO "your-firebase-app@appspot";
