-- Migration 154: remember who last changed each account (bug batch R005c)
--
-- When an account save loses a race (409 VERSION_CONFLICT), the conflict dialog
-- says who made the newer change: "you, in another tab or device", a named
-- budget member, or neutral copy when nobody can be named. That needs the
-- account row to remember its last writer.
--
-- Design (plan representation decision "Account conflict attribution"):
--
-- * `last_modified_by` has NO foreign key on purpose. The name is resolved by a
--   join at conflict time, so deleting a user never rewrites account rows (an
--   ON DELETE SET NULL would UPDATE them and bump their `version`, turning a
--   user deletion into conflicts for everyone else). A dangling id simply
--   resolves to no member and reads as neutral.
-- * The value comes from the transaction-local setting `app.actor_user_id`,
--   which the repository sets with `set_config(..., true)` inside the same
--   transaction as its UPDATE (BaseRepository.setTransactionActor). Transaction
--   local means a pooled connection never carries one user's id into the next
--   transaction. Bank sync and other system writes never set it, so they record
--   NULL and can never name a person.
-- * The trigger compares NEW with OLD BEFORE touching last_modified_by, so a
--   no-op UPDATE (a bank sync writing the balance the row already has) changes
--   neither the attribution nor, therefore, the version.
-- * Trigger order: PostgreSQL fires BEFORE ROW triggers on one table in
--   alphabetical order of trigger name. `tr_accounts_last_modified_by` sorts
--   before `tr_accounts_version` (039), so by the time fn_increment_version
--   compares NEW with OLD, last_modified_by differs only if a real column
--   already did. An attribution-only difference can never count as a change.
--
-- Idempotent: safe to re-run.

ALTER TABLE accounts
  ADD COLUMN IF NOT EXISTS last_modified_by uuid NULL;

COMMENT ON COLUMN accounts.last_modified_by IS
  'pgUserId of the user whose transaction last changed this row (from app.actor_user_id); NULL for system/bank writes or rows unchanged since migration 154. No FK: resolved by join, never exposed as an id.';

CREATE OR REPLACE FUNCTION fn_set_account_last_modified_by()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Only a real change is attributed. Evaluated before the assignment below,
  -- so the attribution itself can never make the row look changed.
  IF NEW IS DISTINCT FROM OLD THEN
    -- current_setting(..., true) returns NULL when the setting was never
    -- defined in this session and '' once a transaction-local value has
    -- ended; both mean "no actor".
    NEW.last_modified_by :=
      NULLIF(current_setting('app.actor_user_id', true), '')::uuid;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION fn_set_account_last_modified_by() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_set_account_last_modified_by() TO db_app;

DROP TRIGGER IF EXISTS tr_accounts_last_modified_by ON accounts;
CREATE TRIGGER tr_accounts_last_modified_by
  BEFORE UPDATE ON accounts
  FOR EACH ROW
  EXECUTE FUNCTION fn_set_account_last_modified_by();
