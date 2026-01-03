-- Migration: 096_fix_owner_modification_trigger.sql
-- Description: Fix "FOR UPDATE is not allowed with aggregate functions" error
--              in fn_prevent_owner_modification() trigger.
--
-- Problem:
--   PostgreSQL doesn't allow FOR UPDATE with aggregate functions like array_agg().
--   The previous migration (095) tried: SELECT array_agg(id) ... FOR UPDATE
--
-- Solution:
--   Use PERFORM with FOR UPDATE to lock rows without aggregation.
--   We don't actually need the IDs - we just need the locking side effect.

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

      -- RACE CONDITION FIX: Lock all owner rows for this budget before counting.
      -- This prevents two concurrent owners from both passing the check.
      -- The SELECT FOR UPDATE will block if another transaction holds locks.
      -- Use PERFORM since we don't need the result - just the locking effect.
      PERFORM id
      FROM budget_access
      WHERE budget_id = OLD.budget_id
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
      FOR UPDATE;

      -- Now count other owners (excluding self) - this count is now accurate
      -- because we hold locks on all owner rows
      SELECT COUNT(*) INTO v_owner_count
      FROM budget_access
      WHERE budget_id = OLD.budget_id
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
        AND id != OLD.id;

      -- For self-DELETE, ensure at least one other owner remains
      IF TG_OP = 'DELETE' THEN
        IF v_owner_count = 0 THEN
          RAISE EXCEPTION 'Cannot leave budget: you are the only owner. Transfer ownership first or delete the budget.'
            USING ERRCODE = 'P0001';
        END IF;

        RETURN OLD; -- Allow self-removal
      END IF;

      -- For self-UPDATE (demotion), also ensure at least one other owner remains
      IF TG_OP = 'UPDATE' AND NEW.permission != 'owner' THEN
        IF v_owner_count = 0 THEN
          RAISE EXCEPTION 'Cannot demote yourself: you are the only owner. Promote another user to owner first.'
            USING ERRCODE = 'P0001';
        END IF;

        RETURN NEW; -- Allow self-demotion when other owners exist
      END IF;

      -- Other self-updates (not demotion) are allowed
      RETURN NEW;
    END IF;

    -- Not self-modification: another owner trying to modify this owner
    -- This is NOT allowed (owners have equal rights)

    -- Special case: CASCADE operations (no current user set)
    -- This happens when:
    --   1. A budget is deleted (CASCADE DELETE on budget_access)
    --   2. A user is deleted (ON DELETE SET NULL sets shared_by_user_id to NULL)
    IF v_current_user_id IS NULL THEN
      IF TG_OP = 'DELETE' THEN
        RETURN OLD; -- Allow CASCADE deletion
      END IF;

      -- For UPDATE, only allow if it's setting shared_by_user_id to NULL
      -- This happens when a user who shared the budget is deleted
      IF TG_OP = 'UPDATE' THEN
        -- Check if only shared_by_user_id is being changed to NULL
        IF OLD.shared_by_user_id IS NOT NULL
           AND NEW.shared_by_user_id IS NULL
           AND OLD.permission = NEW.permission
           AND OLD.budget_id = NEW.budget_id
           AND OLD.shared_with_user_id IS NOT DISTINCT FROM NEW.shared_with_user_id
           AND OLD.accepted_at IS NOT DISTINCT FROM NEW.accepted_at THEN
          RETURN NEW; -- Allow CASCADE SET NULL
        END IF;
      END IF;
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

ALTER FUNCTION fn_prevent_owner_modification() OWNER TO db_owner;

COMMENT ON FUNCTION fn_prevent_owner_modification IS
  'Protects owner equality with race condition prevention: owners cannot modify/remove other owners, but can remove/demote themselves (if not the last owner). Uses PERFORM ... FOR UPDATE to lock rows and prevent concurrent owner departures from both succeeding. Allows pending invitation management, CASCADE deletion, and user deletion CASCADE (SET NULL on shared_by_user_id).';
