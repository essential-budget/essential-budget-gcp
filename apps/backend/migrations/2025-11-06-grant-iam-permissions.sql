-- Grant IAM authentication permissions to service account
-- This must be run as postgres superuser

-- Grant database connection
GRANT CONNECT ON DATABASE "my-eb-app" TO "your-firebase-app@appspot";

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO "your-firebase-app@appspot";

-- Grant table permissions
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "your-firebase-app@appspot";

-- Grant sequence permissions
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "your-firebase-app@appspot";

-- Grant default privileges for future tables/sequences
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "your-firebase-app@appspot";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "your-firebase-app@appspot";

-- Grant execute on functions (needed for stored procedures/functions)
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO "your-firebase-app@appspot";
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO "your-firebase-app@appspot";
