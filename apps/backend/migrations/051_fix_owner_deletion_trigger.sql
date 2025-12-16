-- Migration: 051_fix_owner_deletion_trigger.sql
-- Description: Clarify fn_prevent_owner_modification behavior:
--              - Owners CANNOT delete or modify OTHER owners
--              - Owners CAN delete themselves (leave budget) if not the last owner
--              - Pending invitations can be managed by any owner
-- Author: Claude
-- Date: 2025-12-16

-- ============================================================================
-- OWNER MODIFICATION TRIGGER (CLARIFIED)
-- ============================================================================

-- Rules:
-- 1. Owners CANNOT delete other owners (equal rights protection)
-- 2. Owners CANNOT change other owners' permissions
-- 3. Owners CAN delete themselves (leave) if there's at least one other owner
-- 4. Any owner can manage pending invitations (not yet accepted)
-- 5. Budget CASCADE deletion is allowed (when budget itself is deleted)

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

  -- Allow modification of pending invitations (accepted_at IS NULL)
  -- Any owner can manage pending owner invitations (cancel, etc.)
  IF OLD.accepted_at IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- For accepted owners, check if this is self-modification
  IF OLD.permission = 'owner' AND OLD.accepted_at IS NOT NULL THEN

    -- Self-modification: owner removing/updating their own access
    IF OLD.shared_with_user_id IS NOT NULL
       AND v_current_user_id IS NOT NULL
       AND OLD.shared_with_user_id = v_current_user_id THEN

      -- For self-DELETE, ensure at least one other owner remains
      IF TG_OP = 'DELETE' THEN
        SELECT COUNT(*) INTO v_owner_count
        FROM budget_access
        WHERE budget_id = OLD.budget_id
          AND permission = 'owner'
          AND accepted_at IS NOT NULL
          AND id != OLD.id;

        IF v_owner_count = 0 THEN
          RAISE EXCEPTION 'Cannot leave budget: you are the only owner. Transfer ownership first or delete the budget.'
            USING ERRCODE = 'P0001';
        END IF;

        RETURN OLD; -- Allow self-removal
      END IF;

      -- Self-UPDATE is allowed (e.g., owner demoting themselves)
      RETURN NEW;
    END IF;

    -- Not self-modification: another owner trying to modify this owner
    -- This is NOT allowed (owners have equal rights)

    -- Special case: CASCADE delete (no current user set, budget being deleted)
    IF v_current_user_id IS NULL AND TG_OP = 'DELETE' THEN
      RETURN OLD; -- Allow CASCADE deletion
    END IF;

    -- Block modification of other owners
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Cannot remove another owner. Owners have equal rights and can only remove themselves.'
        USING ERRCODE = 'P0001';
    ELSE
      RAISE EXCEPTION 'Cannot modify another owner''s permission. Owners have equal rights.'
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- Allow modification of non-owners (edit, view permissions)
  RETURN COALESCE(NEW, OLD);
END;
$$;

COMMENT ON FUNCTION fn_prevent_owner_modification IS
  'Protects owner equality: owners cannot modify/remove other owners, but can remove themselves (if not the last owner). Allows pending invitation management and CASCADE deletion.';
