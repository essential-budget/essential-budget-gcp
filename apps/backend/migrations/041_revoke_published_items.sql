-- Migration: 041_revoke_published_items.sql
-- Description: Fix data consistency - published themes and icon sets should also be revoked
--              Publishing now automatically revokes edit/delete permissions

-- =====================================================
-- 1. Revoke published themes that are not yet revoked
-- =====================================================
UPDATE user_themes
SET
  is_revoked = TRUE,
  revoked_at = COALESCE(revoked_at, NOW()),
  updated_at = NOW()
WHERE is_public = TRUE
  AND is_revoked = FALSE;

-- =====================================================
-- 2. Revoke published icon sets that are not yet revoked
-- =====================================================
UPDATE icon_sets
SET
  is_revoked = TRUE,
  revoked_at = COALESCE(revoked_at, NOW()),
  updated_at = NOW()
WHERE is_public = TRUE
  AND is_revoked = FALSE;

-- =====================================================
-- 3. Verify the fix
-- =====================================================
DO $$
DECLARE
  v_inconsistent_themes INTEGER;
  v_inconsistent_icon_sets INTEGER;
BEGIN
  SELECT COUNT(*) INTO v_inconsistent_themes
  FROM user_themes
  WHERE is_public = TRUE AND is_revoked = FALSE;

  SELECT COUNT(*) INTO v_inconsistent_icon_sets
  FROM icon_sets
  WHERE is_public = TRUE AND is_revoked = FALSE;

  IF v_inconsistent_themes > 0 OR v_inconsistent_icon_sets > 0 THEN
    RAISE EXCEPTION 'Data inconsistency remains: % themes, % icon sets are public but not revoked',
      v_inconsistent_themes, v_inconsistent_icon_sets;
  END IF;

  RAISE NOTICE 'Successfully ensured all published items are revoked';
END $$;
