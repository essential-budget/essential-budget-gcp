-- Enable required PostgreSQL extensions for receipt tracking and grocery optimization
-- This must be run first before any other migrations

-- UUID generation
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Full-text search capabilities
CREATE EXTENSION IF NOT EXISTS "pg_trgm";  -- For fuzzy text search
CREATE EXTENSION IF NOT EXISTS "unaccent"; -- For accent-insensitive search

-- Advanced data types
CREATE EXTENSION IF NOT EXISTS "cube";     -- For multi-dimensional indexing
CREATE EXTENSION IF NOT EXISTS "earthdistance"; -- For geographic calculations

-- JSON processing
CREATE EXTENSION IF NOT EXISTS "jsonb_plperl"; -- Advanced JSONB operations

-- Statistics
CREATE EXTENSION IF NOT EXISTS "tablefunc"; -- For crosstab queries
CREATE EXTENSION IF NOT EXISTS "pg_stat_statements"; -- Query performance monitoring