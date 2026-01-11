-- Migration: 013_frontend_errors_grants
-- Description: Add missing grants for frontend_errors table
-- The table exists with RLS policies but was missing the GRANT to db_app,
-- causing "new row violates row-level security policy" errors on INSERT.

-- Set owner to db_owner (idempotent)
ALTER TABLE frontend_errors OWNER TO db_owner;

-- Grant CRUD permissions to db_app
GRANT SELECT, INSERT, UPDATE, DELETE ON frontend_errors TO db_app;
