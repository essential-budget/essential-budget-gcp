-- Migration 019: Fix budget deletion cascade
-- Issue: fn_delete_budget cascade delete was being blocked by fn_prevent_owner_modification trigger
-- Solution: Modify trigger to allow deletion when it's the last owner (which fn_delete_budget enforces)

-- Modify trigger to allow deletion of last owner during budget deletion
CREATE OR REPLACE FUNCTION fn_prevent_owner_modification()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_current_user_id UUID;
  v_owner_count INTEGER;
BEGIN
  -- Safely get current user ID (returns NULL if not set or empty)
  BEGIN
    v_current_user_id := current_setting('app.user_id', true)::uuid;
  EXCEPTION
    WHEN OTHERS THEN
      v_current_user_id := NULL;
  END;

  -- Allow self-modification (user removing/updating their own access)
  IF OLD.shared_with_user_id IS NOT NULL
     AND v_current_user_id IS NOT NULL
     AND OLD.shared_with_user_id = v_current_user_id THEN
    RETURN COALESCE(NEW, OLD); -- Return NEW for UPDATE, OLD for DELETE
  END IF;

  -- Allow modification of pending invitations (accepted_at IS NULL)
  -- Any owner can manage pending owner invitations
  IF OLD.accepted_at IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- NEW: Allow deletion when this is the last owner
  -- This happens during budget deletion via fn_delete_budget()
  IF TG_OP = 'DELETE' AND OLD.permission = 'owner' AND OLD.accepted_at IS NOT NULL THEN
    -- Count remaining owners (excluding the one being deleted)
    SELECT COUNT(*) INTO v_owner_count
    FROM budget_access
    WHERE budget_id = OLD.budget_id
      AND permission = 'owner'
      AND accepted_at IS NOT NULL
      AND id != OLD.id;

    -- If this is the last owner, allow the deletion
    -- This enables fn_delete_budget() to work via CASCADE
    IF v_owner_count = 0 THEN
      RETURN OLD;
    END IF;
  END IF;

  -- Block modification of other accepted owners
  -- Once an owner invitation is accepted, only the owner themselves can modify it
  IF OLD.permission = 'owner' AND OLD.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot modify another owner''s access. Owners have equal rights.'
      USING ERRCODE = 'P0001'; -- raise_exception
  END IF;

  -- Allow modification of non-owners (edit, view permissions)
  RETURN COALESCE(NEW, OLD);
END;
$$;

COMMENT ON FUNCTION fn_prevent_owner_modification IS
  'Prevents owners from modifying other accepted owners'' access. Allows self-modification, modification of pending invitations, and deletion of last owner during budget deletion.';
