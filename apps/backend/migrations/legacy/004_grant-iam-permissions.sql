-- Grant IAM User Database Permissions
-- This creates and grants the Cloud Run service account permissions to access the database

-- Create IAM user if it doesn't exist
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'your-firebase-app@appspot') THEN
    CREATE ROLE "your-firebase-app@appspot" WITH LOGIN;
  END IF;
END
$$;

-- Grant connection to database (dynamic - works in any database)
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO %I',
    current_database(),
    'your-firebase-app@appspot'
  );
END
$$;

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
