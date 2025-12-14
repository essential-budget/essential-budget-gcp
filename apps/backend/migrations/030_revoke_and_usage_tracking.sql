-- Migration: 030_revoke_and_usage_tracking.sql
-- Description: Add revoke columns to themes and icon sets for lifecycle management
--              Add usage tracking functions for deletion protection

-- =====================================================
-- 1. Add revoke columns to user_themes
-- =====================================================
ALTER TABLE user_themes ADD COLUMN IF NOT EXISTS is_revoked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE user_themes ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
ALTER TABLE user_themes ADD COLUMN IF NOT EXISTS unreferenced_at TIMESTAMPTZ;

-- Index for cleanup job queries
CREATE INDEX IF NOT EXISTS idx_user_themes_revoked ON user_themes(is_revoked, is_public, unreferenced_at)
WHERE is_revoked = TRUE;

-- =====================================================
-- 2. Add revoke columns to icon_sets
-- =====================================================
ALTER TABLE icon_sets ADD COLUMN IF NOT EXISTS is_revoked BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE icon_sets ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
ALTER TABLE icon_sets ADD COLUMN IF NOT EXISTS unreferenced_at TIMESTAMPTZ;

-- Index for cleanup job queries
CREATE INDEX IF NOT EXISTS idx_icon_sets_revoked ON icon_sets(is_revoked, is_public, unreferenced_at)
WHERE is_revoked = TRUE;

-- =====================================================
-- 3. Function to get theme usage by budgets
-- =====================================================
CREATE OR REPLACE FUNCTION fn_theme_usage(
  p_user_id UUID,
  p_theme_id UUID
)
RETURNS TABLE (
  total_budgets BIGINT,
  accessible_budgets JSONB,
  inaccessible_count BIGINT
) AS $$
BEGIN
  RETURN QUERY
  WITH budget_usage AS (
    SELECT
      b.id,
      b.name,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = b.id
            AND ba.shared_with_user_id = p_user_id
            AND ba.accepted_at IS NOT NULL
            AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        ) THEN TRUE
        ELSE FALSE
      END as user_has_access
    FROM budgets b
    WHERE b.theme_id = p_theme_id
  )
  SELECT
    COUNT(*)::BIGINT as total_budgets,
    COALESCE(
      jsonb_agg(
        jsonb_build_object('id', bu.id, 'name', bu.name)
      ) FILTER (WHERE bu.user_has_access = TRUE),
      '[]'::jsonb
    ) as accessible_budgets,
    COUNT(*) FILTER (WHERE bu.user_has_access = FALSE)::BIGINT as inaccessible_count
  FROM budget_usage bu;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_theme_usage(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_theme_usage(UUID, UUID) TO db_app;

-- =====================================================
-- 4. Function to get icon set usage by budgets
-- =====================================================
CREATE OR REPLACE FUNCTION fn_icon_set_usage(
  p_user_id UUID,
  p_icon_set_id UUID
)
RETURNS TABLE (
  total_budgets BIGINT,
  accessible_budgets JSONB,
  inaccessible_count BIGINT
) AS $$
BEGIN
  RETURN QUERY
  WITH budget_usage AS (
    SELECT
      b.id,
      b.name,
      CASE
        WHEN EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = b.id
            AND ba.shared_with_user_id = p_user_id
            AND ba.accepted_at IS NOT NULL
            AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        ) THEN TRUE
        ELSE FALSE
      END as user_has_access
    FROM budgets b
    WHERE b.icon_set_id = p_icon_set_id
  )
  SELECT
    COUNT(*)::BIGINT as total_budgets,
    COALESCE(
      jsonb_agg(
        jsonb_build_object('id', bu.id, 'name', bu.name)
      ) FILTER (WHERE bu.user_has_access = TRUE),
      '[]'::jsonb
    ) as accessible_budgets,
    COUNT(*) FILTER (WHERE bu.user_has_access = FALSE)::BIGINT as inaccessible_count
  FROM budget_usage bu;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_icon_set_usage(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_icon_set_usage(UUID, UUID) TO db_app;

-- =====================================================
-- 5. Function to check implicit theme access via budget sharing
-- =====================================================
CREATE OR REPLACE FUNCTION fn_user_can_view_theme(
  p_user_id UUID,
  p_theme_id UUID
)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM user_themes t
    WHERE t.id = p_theme_id
      AND (
        t.user_id = p_user_id  -- Owner
        OR t.is_public = TRUE   -- Public
        OR EXISTS (             -- Has access via shared budget
          SELECT 1 FROM budgets b
          JOIN budget_access ba ON ba.budget_id = b.id
          WHERE b.theme_id = p_theme_id
            AND ba.shared_with_user_id = p_user_id
            AND ba.accepted_at IS NOT NULL
            AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        )
      )
  );
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_user_can_view_theme(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_user_can_view_theme(UUID, UUID) TO db_app;

-- =====================================================
-- 6. Function to check implicit icon set access via budget sharing
-- =====================================================
CREATE OR REPLACE FUNCTION fn_user_can_view_icon_set(
  p_user_id UUID,
  p_icon_set_id UUID
)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM icon_sets s
    WHERE s.id = p_icon_set_id
      AND (
        s.creator_id = p_user_id  -- Owner
        OR s.is_public = TRUE      -- Public
        OR EXISTS (                -- Has access via shared budget
          SELECT 1 FROM budgets b
          JOIN budget_access ba ON ba.budget_id = b.id
          WHERE b.icon_set_id = p_icon_set_id
            AND ba.shared_with_user_id = p_user_id
            AND ba.accepted_at IS NOT NULL
            AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        )
      )
  );
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_user_can_view_icon_set(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_user_can_view_icon_set(UUID, UUID) TO db_app;

-- =====================================================
-- 7. Function to revoke theme permissions
-- =====================================================
CREATE OR REPLACE FUNCTION fn_revoke_theme(
  p_user_id UUID,
  p_theme_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
  v_result BOOLEAN := FALSE;
BEGIN
  UPDATE user_themes
  SET is_revoked = TRUE, revoked_at = NOW(), updated_at = NOW()
  WHERE id = p_theme_id
    AND user_id = p_user_id
    AND is_revoked = FALSE
  RETURNING TRUE INTO v_result;

  RETURN COALESCE(v_result, FALSE);
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_revoke_theme(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_revoke_theme(UUID, UUID) TO db_app;

-- =====================================================
-- 8. Function to revoke icon set permissions
-- =====================================================
CREATE OR REPLACE FUNCTION fn_revoke_icon_set(
  p_user_id UUID,
  p_icon_set_id UUID
)
RETURNS BOOLEAN AS $$
DECLARE
  v_result BOOLEAN := FALSE;
BEGIN
  UPDATE icon_sets
  SET is_revoked = TRUE, revoked_at = NOW(), updated_at = NOW()
  WHERE id = p_icon_set_id
    AND creator_id = p_user_id
    AND is_revoked = FALSE
  RETURNING TRUE INTO v_result;

  RETURN COALESCE(v_result, FALSE);
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_revoke_icon_set(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_revoke_icon_set(UUID, UUID) TO db_app;

-- =====================================================
-- 9. Trigger to track unreferenced_at for themes
-- =====================================================
CREATE OR REPLACE FUNCTION fn_track_theme_unreferenced()
RETURNS TRIGGER AS $$
BEGIN
  -- When a budget's theme_id is cleared
  IF OLD.theme_id IS NOT NULL AND (NEW.theme_id IS NULL OR NEW.theme_id != OLD.theme_id) THEN
    -- Check if the old theme is revoked and has no other references
    UPDATE user_themes
    SET unreferenced_at = NOW()
    WHERE id = OLD.theme_id
      AND is_revoked = TRUE
      AND NOT EXISTS (
        SELECT 1 FROM budgets b WHERE b.theme_id = OLD.theme_id AND b.id != OLD.id
      );
  END IF;

  -- When a budget gets a new theme_id
  IF NEW.theme_id IS NOT NULL AND (OLD.theme_id IS NULL OR NEW.theme_id != OLD.theme_id) THEN
    -- Clear unreferenced_at if it was set
    UPDATE user_themes
    SET unreferenced_at = NULL
    WHERE id = NEW.theme_id
      AND unreferenced_at IS NOT NULL;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_track_theme_unreferenced() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_track_theme_unreferenced() TO db_app;

DROP TRIGGER IF EXISTS trg_track_theme_unreferenced ON budgets;
CREATE TRIGGER trg_track_theme_unreferenced
AFTER UPDATE OF theme_id ON budgets
FOR EACH ROW
EXECUTE FUNCTION fn_track_theme_unreferenced();

-- =====================================================
-- 10. Trigger to track unreferenced_at for icon sets
-- =====================================================
CREATE OR REPLACE FUNCTION fn_track_icon_set_unreferenced()
RETURNS TRIGGER AS $$
BEGIN
  -- When a budget's icon_set_id is cleared
  IF OLD.icon_set_id IS NOT NULL AND (NEW.icon_set_id IS NULL OR NEW.icon_set_id != OLD.icon_set_id) THEN
    -- Check if the old icon set is revoked and has no other references
    UPDATE icon_sets
    SET unreferenced_at = NOW()
    WHERE id = OLD.icon_set_id
      AND is_revoked = TRUE
      AND NOT EXISTS (
        SELECT 1 FROM budgets b WHERE b.icon_set_id = OLD.icon_set_id AND b.id != OLD.id
      );
  END IF;

  -- When a budget gets a new icon_set_id
  IF NEW.icon_set_id IS NOT NULL AND (OLD.icon_set_id IS NULL OR NEW.icon_set_id != OLD.icon_set_id) THEN
    -- Clear unreferenced_at if it was set
    UPDATE icon_sets
    SET unreferenced_at = NULL
    WHERE id = NEW.icon_set_id
      AND unreferenced_at IS NOT NULL;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_track_icon_set_unreferenced() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_track_icon_set_unreferenced() TO db_app;

DROP TRIGGER IF EXISTS trg_track_icon_set_unreferenced ON budgets;
CREATE TRIGGER trg_track_icon_set_unreferenced
AFTER UPDATE OF icon_set_id ON budgets
FOR EACH ROW
EXECUTE FUNCTION fn_track_icon_set_unreferenced();

-- =====================================================
-- 11. Trigger for budget deletion - track unreferenced
-- =====================================================
CREATE OR REPLACE FUNCTION fn_track_budget_delete_unreferenced()
RETURNS TRIGGER AS $$
BEGIN
  -- When a budget is deleted, check if theme/icon_set become unreferenced
  IF OLD.theme_id IS NOT NULL THEN
    UPDATE user_themes
    SET unreferenced_at = NOW()
    WHERE id = OLD.theme_id
      AND is_revoked = TRUE
      AND NOT EXISTS (
        SELECT 1 FROM budgets b WHERE b.theme_id = OLD.theme_id
      );
  END IF;

  IF OLD.icon_set_id IS NOT NULL THEN
    UPDATE icon_sets
    SET unreferenced_at = NOW()
    WHERE id = OLD.icon_set_id
      AND is_revoked = TRUE
      AND NOT EXISTS (
        SELECT 1 FROM budgets b WHERE b.icon_set_id = OLD.icon_set_id
      );
  END IF;

  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_track_budget_delete_unreferenced() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_track_budget_delete_unreferenced() TO db_app;

DROP TRIGGER IF EXISTS trg_track_budget_delete_unreferenced ON budgets;
CREATE TRIGGER trg_track_budget_delete_unreferenced
AFTER DELETE ON budgets
FOR EACH ROW
EXECUTE FUNCTION fn_track_budget_delete_unreferenced();

-- =====================================================
-- 12. Verify columns exist
-- =====================================================
DO $$
BEGIN
  -- Verify user_themes columns
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'user_themes' AND column_name = 'is_revoked'
  ) THEN
    RAISE EXCEPTION 'Failed to add is_revoked column to user_themes';
  END IF;

  -- Verify icon_sets columns
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'icon_sets' AND column_name = 'is_revoked'
  ) THEN
    RAISE EXCEPTION 'Failed to add is_revoked column to icon_sets';
  END IF;

  RAISE NOTICE 'Successfully added revoke columns and usage tracking functions';
END $$;
