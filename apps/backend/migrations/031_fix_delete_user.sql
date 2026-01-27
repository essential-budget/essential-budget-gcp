-- Migration 031: Fix fn_delete_user broken by migration 028 dropping account_deletion_log
-- The function still tried to INSERT into account_deletion_log, causing user deletion to fail.
-- Rewritten to remove audit log references and return VOID instead of UUID.

DROP FUNCTION IF EXISTS fn_delete_user(UUID, VARCHAR, TEXT, VARCHAR);

CREATE OR REPLACE FUNCTION fn_delete_user(
  p_user_id UUID,
  p_ip_address VARCHAR DEFAULT NULL,
  p_user_agent TEXT DEFAULT NULL,
  p_correlation_id VARCHAR DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Delete the user (cascades to all related data via FK ON DELETE CASCADE)
  DELETE FROM users WHERE id = p_user_id;
END;
$$;

ALTER FUNCTION fn_delete_user(UUID, VARCHAR, TEXT, VARCHAR) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_delete_user(UUID, VARCHAR, TEXT, VARCHAR) TO db_app;
