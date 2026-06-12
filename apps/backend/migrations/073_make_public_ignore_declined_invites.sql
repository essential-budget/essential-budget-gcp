-- Migration 073: declined invites must not block making a budget public
--
-- fn_make_budget_public (last defined in migration 015) refuses when ANY
-- budget_access row beyond the owner exists - including rows whose invite
-- was DECLINED (rejected_at set, accepted_at null). A declined invitee
-- never had access and never entered data, so the legal rationale for the
-- restriction (shared users' data being published without consent) does
-- not apply; yet a single declined invitation permanently blocked the
-- budget from ever becoming public, with no way for the owner to clear
-- the tombstone row from the UI.
--
-- Found by the sharing e2e spec (invite -> decline -> make public).
--
-- Fix: exclude rejected rows from the share count. Pending (undecided)
-- invites and accepted shares still block, unchanged. Everything else in
-- the function is byte-identical to migration 015's version.
--
-- Idempotent: CREATE OR REPLACE with the same signature.

CREATE OR REPLACE FUNCTION fn_make_budget_public(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS TABLE(deleted_share_count INTEGER) AS $$
DECLARE
  v_current_access_type SMALLINT;
  v_has_plaid_data BOOLEAN;
  v_share_count INTEGER;
  v_deleted_count INTEGER;
  v_updated_count INTEGER;
BEGIN
  -- Check budget state with ownership verification in single query
  -- This prevents information leakage about budgets user doesn't own
  SELECT b.access_type, b.plaid_data_present
  INTO v_current_access_type, v_has_plaid_data
  FROM budgets b
  INNER JOIN budget_access ba ON ba.budget_id = b.id
  WHERE b.id = p_budget_id
    AND ba.shared_with_user_id = p_user_id
    AND ba.permission = 'owner'
    AND ba.accepted_at IS NOT NULL;

  -- If no row returned, user is not owner (or budget doesn't exist)
  IF v_current_access_type IS NULL THEN
    RAISE EXCEPTION 'Only budget owners can make it public';
  END IF;

  IF v_current_access_type = 3 THEN
    RAISE EXCEPTION 'Budget is already public';
  END IF;

  IF v_has_plaid_data THEN
    RAISE EXCEPTION 'Cannot make budget public: budget contains Plaid data which cannot be shared publicly due to legal restrictions';
  END IF;

  -- Check total access count (legal requirement: only single-owner budgets can be made public)
  -- Multiple owners, accepted shares, or undecided pending invites block
  -- public conversion because:
  -- 1. Data entered by shared users could be published without their consent
  -- 2. Co-owners should agree before making budget public
  -- DECLINED invites (rejected_at set) do not block: the invitee never had
  -- access and never entered data.
  SELECT COUNT(*)::INTEGER INTO v_share_count
  FROM budget_access ba
  INNER JOIN budget_access owner_ba ON owner_ba.budget_id = ba.budget_id
  WHERE ba.budget_id = p_budget_id
    AND ba.rejected_at IS NULL
    AND owner_ba.shared_with_user_id = p_user_id
    AND owner_ba.permission = 'owner'
    AND owner_ba.accepted_at IS NOT NULL;

  IF v_share_count > 1 THEN
    RAISE EXCEPTION 'Shared budgets cannot be made public.';
  END IF;

  -- Atomic RLS: Delete non-owner shares with ownership check embedded in WHERE
  -- (Only declined-invite tombstones can remain at this point; clear them
  -- so the public budget carries no share residue)
  WITH deleted AS (
    DELETE FROM budget_access ba
    WHERE ba.budget_id = p_budget_id
      AND ba.permission != 'owner'
      AND EXISTS (
        SELECT 1 FROM budget_access owner_ba
        WHERE owner_ba.budget_id = p_budget_id
          AND owner_ba.shared_with_user_id = p_user_id
          AND owner_ba.permission = 'owner'
          AND owner_ba.accepted_at IS NOT NULL
      )
    RETURNING ba.id
  )
  SELECT COUNT(*)::INTEGER INTO v_deleted_count FROM deleted;

  -- Atomic RLS: Update budget with ownership check embedded in WHERE
  -- Only set access_type - no more is_public/is_shared columns
  WITH updated AS (
    UPDATE budgets b
    SET
      access_type = 3,
      made_public_by_user_id = p_user_id,
      made_public_at = NOW(),
      updated_at = NOW()
    WHERE b.id = p_budget_id
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = p_budget_id
          AND ba.shared_with_user_id = p_user_id
          AND ba.permission = 'owner'
          AND ba.accepted_at IS NOT NULL
      )
    RETURNING b.id
  )
  SELECT COUNT(*)::INTEGER INTO v_updated_count FROM updated;

  -- Verify update succeeded (defense in depth)
  IF v_updated_count = 0 THEN
    RAISE EXCEPTION 'Failed to update budget - permission denied';
  END IF;

  RETURN QUERY SELECT v_deleted_count;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_make_budget_public(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_public(UUID, UUID) TO db_app;
