-- Migration: Fix orphaned budgets when user deletes their account
--
-- Problem: When a user deletes their account, budgets where they are the ONLY owner
-- become orphaned (no owners) because ON DELETE CASCADE only removes budget_access rows.
--
-- Solution: Update the fn_cleanup_private_content_on_user_delete() trigger function
-- to also delete budgets where the user is the sole owner BEFORE the user is deleted.

CREATE OR REPLACE FUNCTION public.fn_cleanup_private_content_on_user_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- Delete budgets where this user is the ONLY owner
  -- This must happen BEFORE the user is deleted (while budget_access still has their rows)
  -- The cascade will automatically delete all child data (accounts, categories, items, etc.)
  DELETE FROM budgets
  WHERE id IN (
    SELECT ba.budget_id
    FROM budget_access ba
    WHERE ba.shared_with_user_id = OLD.id
      AND ba.permission = 'owner'
      AND NOT EXISTS (
        -- Check if there are any OTHER owners
        SELECT 1 FROM budget_access ba2
        WHERE ba2.budget_id = ba.budget_id
          AND ba2.permission = 'owner'
          AND ba2.shared_with_user_id != OLD.id
      )
  );

  -- Delete private (unpublished) themes that would now be orphaned
  DELETE FROM user_themes
  WHERE user_id = OLD.id AND is_public = FALSE;

  -- Delete private (unpublished) icon sets that would now be orphaned
  DELETE FROM icon_sets
  WHERE creator_id = OLD.id AND is_public = FALSE;

  RETURN OLD;
END;
$$;

-- Ensure proper ownership
ALTER FUNCTION public.fn_cleanup_private_content_on_user_delete() OWNER TO db_owner;

COMMENT ON FUNCTION public.fn_cleanup_private_content_on_user_delete() IS
'Cleanup trigger that runs BEFORE user deletion. Deletes:
1. Budgets where user is the sole owner (cascades to all child data)
2. Private (unpublished) themes
3. Private (unpublished) icon sets
Shared budgets with other owners are preserved (user access removed via FK cascade).';
