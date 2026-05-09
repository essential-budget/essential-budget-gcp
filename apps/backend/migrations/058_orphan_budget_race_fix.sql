-- Migration 058: Close the orphan-budget race in fn_delete_budget_when_last_owner_removed
--
-- Problem
-- -------
-- The AFTER DELETE trigger on budget_access auto-deletes a budget when the last
-- owner row is removed. Its check uses NOT EXISTS without row locking, so two
-- concurrent transactions that each remove one of two co-owners can both see
-- the other transaction's owner row and conclude "another owner remains." Both
-- commit, the budget loses both owner_access rows, and the budget itself is
-- left without any owner_access — orphaned in the database, unreachable from
-- the application.
--
-- The race window is small but real. The most plausible trigger is two
-- co-owners initiating account deletion within the same few milliseconds: each
-- transaction's BEFORE DELETE on users (fn_cleanup_private_content_on_user_delete)
-- sees the other as still owner, declines to delete the budget, and proceeds
-- to cascade-delete its own budget_access row. The AFTER DELETE trigger on
-- budget_access is the catch-all safety net for "owner removed via any path"
-- but its NOT EXISTS query is racy.
--
-- Fix
-- ---
-- Lock the budget row itself with `FOR UPDATE` before the remaining-owners
-- check. Both concurrent owner-removal transactions serialize on the same
-- shared resource (the budget row), so the second transaction blocks until
-- the first commits and then re-evaluates against the post-commit state.
--
-- Why we cannot lock the remaining owner rows directly
-- ----------------------------------------------------
-- An earlier attempt put `FOR UPDATE` on the NOT EXISTS subquery (locking the
-- still-existing budget_access rows for the budget). That deadlocks under the
-- target scenario: each transaction's cascade-delete already holds a row-level
-- DELETE lock on its own owner_access row, and each transaction's trigger
-- then asks for `FOR UPDATE` on the *other* transaction's row — circular
-- wait, deadlock detected, one transaction aborts and surfaces a 500 to the
-- user. Locking the budget row is a single shared resource: both transactions
-- queue on it, no circular wait, no deadlock.
--
-- Behavior
-- --------
-- - For a normal sole-owner removal (no concurrency), the trigger acquires the
--   budget-row lock briefly, finds zero remaining owners, and deletes the
--   budget. The budget-row lock is released by the cascading DELETE that
--   follows. Unchanged outcome.
-- - For a normal multi-owner removal (still concurrency-safe), the trigger
--   locks the budget row, finds at least one remaining owner, does not
--   delete. Lock released at commit; brief contention only.
-- - For two concurrent owner removals on the same budget, the second
--   transaction blocks on the first's budget-row lock until the first commits,
--   then re-evaluates and deletes the budget. No orphan, no deadlock.
--
-- Performance
-- -----------
-- The lock is held only for the duration of the AFTER DELETE trigger's
-- transaction (typically a single user-initiated mutation, milliseconds). It
-- is a single row lock on the budget being mutated, contended only by other
-- writers on the same budget row.

CREATE OR REPLACE FUNCTION public.fn_delete_budget_when_last_owner_removed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- If an owner access was deleted, check if budget still has any owners.
  -- The FOR UPDATE on the budget row serializes concurrent owner-removal
  -- transactions on the same budget so the second one re-evaluates against
  -- the first's committed state. See the migration header for why we lock
  -- the budget row rather than the remaining budget_access owner rows
  -- (the latter deadlocks against the cascade's own row-delete locks).
  IF OLD.permission = 'owner' THEN
    PERFORM 1 FROM budgets WHERE id = OLD.budget_id FOR UPDATE;

    IF NOT EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = OLD.budget_id
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
    ) THEN
      DELETE FROM budgets WHERE id = OLD.budget_id;
    END IF;
  END IF;

  RETURN OLD;
END;
$$;

ALTER FUNCTION public.fn_delete_budget_when_last_owner_removed() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_delete_budget_when_last_owner_removed() TO db_app;

COMMENT ON FUNCTION public.fn_delete_budget_when_last_owner_removed() IS
'Automatically delete a budget when the last owner is removed from budget_access. Locks the budget row with FOR UPDATE so two concurrent owner-removal transactions on the same budget serialize on a single shared resource and cannot both decline to delete (which would orphan the budget). Locking the remaining budget_access owner rows would deadlock against the cascade''s own row-delete locks.';
