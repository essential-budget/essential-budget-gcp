-- Migration: 028_enforce_theme_icon_set_fk.sql
-- Description: Ensure FK constraints exist on budgets.theme_id and budgets.icon_set_id
--              Clean up any orphaned references and add constraints if missing

-- =====================================================
-- 1. Clean up orphaned theme references
-- =====================================================
UPDATE budgets
SET theme_id = NULL, updated_at = NOW()
WHERE theme_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM user_themes t WHERE t.id = budgets.theme_id);

-- =====================================================
-- 2. Clean up orphaned icon set references
-- =====================================================
UPDATE budgets
SET icon_set_id = NULL, updated_at = NOW()
WHERE icon_set_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM icon_sets i WHERE i.id = budgets.icon_set_id);

-- =====================================================
-- 3. Add FK constraint for theme_id if not exists
-- =====================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'budgets_theme_id_fkey'
      AND conrelid = 'budgets'::regclass
  ) THEN
    ALTER TABLE budgets
    ADD CONSTRAINT budgets_theme_id_fkey
    FOREIGN KEY (theme_id) REFERENCES user_themes(id) ON DELETE SET NULL;

    RAISE NOTICE 'Added FK constraint budgets_theme_id_fkey';
  ELSE
    RAISE NOTICE 'FK constraint budgets_theme_id_fkey already exists';
  END IF;
END $$;

-- =====================================================
-- 4. Add FK constraint for icon_set_id if not exists
-- =====================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'budgets_icon_set_id_fkey'
      AND conrelid = 'budgets'::regclass
  ) THEN
    ALTER TABLE budgets
    ADD CONSTRAINT budgets_icon_set_id_fkey
    FOREIGN KEY (icon_set_id) REFERENCES icon_sets(id) ON DELETE SET NULL;

    RAISE NOTICE 'Added FK constraint budgets_icon_set_id_fkey';
  ELSE
    RAISE NOTICE 'FK constraint budgets_icon_set_id_fkey already exists';
  END IF;
END $$;

-- =====================================================
-- 5. Verify constraints are in place
-- =====================================================
DO $$
DECLARE
  theme_fk_exists BOOLEAN;
  icon_set_fk_exists BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'budgets_theme_id_fkey'
      AND conrelid = 'budgets'::regclass
  ) INTO theme_fk_exists;

  SELECT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'budgets_icon_set_id_fkey'
      AND conrelid = 'budgets'::regclass
  ) INTO icon_set_fk_exists;

  IF NOT theme_fk_exists THEN
    RAISE EXCEPTION 'Failed to create budgets_theme_id_fkey constraint';
  END IF;

  IF NOT icon_set_fk_exists THEN
    RAISE EXCEPTION 'Failed to create budgets_icon_set_id_fkey constraint';
  END IF;

  RAISE NOTICE 'All FK constraints verified successfully';
END $$;
