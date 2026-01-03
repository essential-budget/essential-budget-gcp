-- Grant Cloud Build Service Account Permissions for Migrations
--
-- NOTE: This migration is mostly historical. The actual grants were performed
-- manually via Cloud SQL Studio as the postgres superuser because:
-- 1. Table ownership needed to be transferred to owner@example.com
-- 2. Cloud Build SA needed to be granted the owner@example.com role
-- 3. Backend SA needed DML privileges on all tables
--
-- These operations required superuser privileges that IAM users don't have.
--
-- The grants performed were:
-- - GRANT "owner@example.com" TO "000000000000-compute@developer" (Cloud Build inherits ownership)
-- - GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES to "your-firebase-app@appspot"
-- - ALTER DEFAULT PRIVILEGES to grant future tables to backend SA
--
-- This file exists so the migrations table correctly reflects what was done.

-- This is a no-op since the role already exists
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '000000000000-compute@developer') THEN
    RAISE NOTICE 'Cloud Build SA role does not exist - this is unexpected';
  END IF;
END
$$;
