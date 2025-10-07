-- Grant all necessary permissions to the IAM service account user
-- This must be run as the postgres superuser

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
