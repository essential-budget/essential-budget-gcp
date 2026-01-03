-- Migration: 021_drop_custom_icons.sql
-- Description: Remove custom icons feature (AI-generated SVG icons)
-- Reason: Feature removed - AI not good at generating consistent SVGs.
--         Will be reimplemented with PNG-to-SVG theme generation approach.
-- Created: 2025-12-04

-- =============================================================================
-- 1. ENSURE db_owner ROLE EXISTS AND CURRENT USER IS A MEMBER
-- =============================================================================
DO $$
BEGIN
  -- Create db_owner if it doesn't exist
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'db_owner') THEN
    CREATE ROLE db_owner NOLOGIN;
    RAISE NOTICE 'Created db_owner role';
  END IF;

  -- Grant db_owner to current user (so we can drop objects owned by db_owner)
  -- Skip if:
  --   1. Current user IS db_owner (can't grant a role to itself)
  --   2. Current user is already a member of db_owner
  IF current_user = 'db_owner' THEN
    RAISE NOTICE 'Current user IS db_owner, no grant needed';
  ELSIF EXISTS (
    SELECT 1 FROM pg_auth_members am
    JOIN pg_roles r ON am.roleid = r.oid
    JOIN pg_roles m ON am.member = m.oid
    WHERE r.rolname = 'db_owner' AND m.rolname = current_user
  ) THEN
    RAISE NOTICE 'User % is already a member of db_owner', current_user;
  ELSE
    EXECUTE format('GRANT db_owner TO %I', current_user);
    RAISE NOTICE 'Granted db_owner to %', current_user;
  END IF;
END $$;

-- =============================================================================
-- 2. TRANSFER OWNERSHIP TO db_owner (handles objects created before 019)
-- =============================================================================
DO $$
BEGIN
  -- Transfer view ownership (if it exists and we can)
  IF EXISTS (SELECT FROM pg_views WHERE viewname = 'v_budget_custom_icons') THEN
    BEGIN
      EXECUTE 'ALTER VIEW v_budget_custom_icons OWNER TO db_owner';
      RAISE NOTICE 'Transferred v_budget_custom_icons ownership to db_owner';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not transfer v_budget_custom_icons ownership (will try CASCADE drop)';
    END;
  END IF;

  -- Transfer function ownership
  IF EXISTS (SELECT FROM pg_proc WHERE proname = 'fn_count_custom_icons') THEN
    BEGIN
      EXECUTE 'ALTER FUNCTION fn_count_custom_icons(UUID) OWNER TO db_owner';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not transfer fn_count_custom_icons ownership';
    END;
  END IF;

  IF EXISTS (SELECT FROM pg_proc WHERE proname = 'fn_user_custom_icon_count') THEN
    BEGIN
      EXECUTE 'ALTER FUNCTION fn_user_custom_icon_count(UUID) OWNER TO db_owner';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not transfer fn_user_custom_icon_count ownership';
    END;
  END IF;

  IF EXISTS (SELECT FROM pg_proc WHERE proname = 'fn_get_icon_category_id') THEN
    BEGIN
      EXECUTE 'ALTER FUNCTION fn_get_icon_category_id(VARCHAR) OWNER TO db_owner';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not transfer fn_get_icon_category_id ownership';
    END;
  END IF;

  -- Transfer table ownership
  IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'budget_custom_icons') THEN
    BEGIN
      EXECUTE 'ALTER TABLE budget_custom_icons OWNER TO db_owner';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not transfer budget_custom_icons ownership';
    END;
  END IF;

  IF EXISTS (SELECT FROM pg_tables WHERE tablename = 'icon_categories') THEN
    BEGIN
      EXECUTE 'ALTER TABLE icon_categories OWNER TO db_owner';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not transfer icon_categories ownership';
    END;
  END IF;

  -- Transfer sequence ownership
  IF EXISTS (SELECT FROM pg_sequences WHERE sequencename = 'icon_categories_id_seq') THEN
    BEGIN
      EXECUTE 'ALTER SEQUENCE icon_categories_id_seq OWNER TO db_owner';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'Could not transfer icon_categories_id_seq ownership';
    END;
  END IF;
END $$;

-- =============================================================================
-- 3. DROP FUNCTIONS (as db_owner member, we can drop what db_owner owns)
-- =============================================================================
DROP FUNCTION IF EXISTS fn_count_custom_icons(UUID);
DROP FUNCTION IF EXISTS fn_user_custom_icon_count(UUID);
DROP FUNCTION IF EXISTS fn_get_icon_category_id(VARCHAR(50));

-- =============================================================================
-- 4. DROP TABLES (CASCADE drops dependent view v_budget_custom_icons)
-- =============================================================================
DROP TABLE IF EXISTS budget_custom_icons CASCADE;
DROP TABLE IF EXISTS icon_categories CASCADE;
