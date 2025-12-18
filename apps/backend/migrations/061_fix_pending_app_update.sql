-- ============================================================================
-- FIX: fn_get_pending_app_update should only return the LATEST version
-- ============================================================================
-- Bug: The previous implementation returned any version different from the
-- user's current version, ordered by created_at DESC. If user was on 1.1.25
-- and 1.1.24 existed in the table, it would return 1.1.24 as a "pending update".
--
-- Fix: Only check if the absolute LATEST version differs from the user's version.

CREATE OR REPLACE FUNCTION fn_get_pending_app_update(
  p_user_id UUID,
  p_current_version VARCHAR(20)
)
RETURNS TABLE (
  id UUID,
  version VARCHAR(20),
  release_notes TEXT,
  created_at TIMESTAMPTZ
) AS $$
BEGIN
  RETURN QUERY
  SELECT au.id, au.version, au.release_notes, au.created_at
  FROM app_updates au
  WHERE au.version != p_current_version
    -- Only consider the absolute latest version in the table
    AND au.created_at = (SELECT MAX(created_at) FROM app_updates)
    -- Only show updates released after user signed up
    AND au.created_at > (SELECT u.created_at FROM users u WHERE u.id = p_user_id)
    -- Exclude dismissed updates
    AND NOT EXISTS (
      SELECT 1 FROM user_app_update_dismissals d
      WHERE d.user_id = p_user_id AND d.app_update_id = au.id
    )
  LIMIT 1;
END;
$$ LANGUAGE plpgsql STABLE;

COMMENT ON FUNCTION fn_get_pending_app_update IS
  'Returns the latest app update for a user if they are not on the newest version, or NULL if up to date.';
