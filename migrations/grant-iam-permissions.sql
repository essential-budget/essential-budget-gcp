-- Grant IAM User Database Permissions
-- This grants the Cloud Run service account permissions to access the database

-- Grant connection to database
GRANT CONNECT ON DATABASE "my-eb-app" TO "your-firebase-app@appspot";

-- Grant schema usage
GRANT USAGE ON SCHEMA public TO "your-firebase-app@appspot";

-- Grant table permissions
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "your-firebase-app@appspot";

-- Grant sequence permissions (for auto-increment IDs)
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "your-firebase-app@appspot";

-- Set default privileges for future tables
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "your-firebase-app@appspot";

-- Set default privileges for future sequences
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO "your-firebase-app@appspot";
