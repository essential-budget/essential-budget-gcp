-- Migration 155: deleting a budget deletes its notifications (bug batch R010, D-121)
--
-- Notifications have no budget_id column: the budget a notification is about
-- lives in its JSON `data`. So nothing cascaded when a budget was deleted, and
-- every member kept rows (invitations, access changes, price alerts, bill
-- reminders) about a budget that no longer exists.
--
-- Design (plan representation decision "Budget reference inside a
-- notification", locked decision L4):
--
-- * ONE predicate, `fn_notification_references_budget(type, data, budget_id)`:
--   a notification is about a budget when `data->>'budgetId'` names it, or,
--   for the `bill_due_digest` type, when any entry of `data->'bills'` names it
--   (a digest summarizes bills across all of a user's budgets). The backend
--   reads the affected users with the same function, so the rows the trigger
--   removes and the users told to refresh cannot drift apart. It is a plain
--   IMMUTABLE SQL expression, so PostgreSQL inlines it into the caller's WHERE
--   and can use the two indexes below.
-- * A BEFORE DELETE row trigger on `budgets`, like the existing
--   trigger_cascade_delete_{changes,history,transactions}_on_budget_delete
--   ones. It therefore runs on EVERY path that deletes a budget: the owner's
--   fn_delete_budget, the last owner's access row being removed
--   (fn_delete_budget_when_last_owner_removed) and account deletion (which
--   reaches the budget through that same access-row trigger). It runs inside
--   the deleting transaction, so a rolled-back delete keeps every
--   notification. Revoking someone's access deletes no budget and so never
--   reaches this trigger.
-- * Every notification about the budget is deleted, for every user, except
--   bill digests, which also list other budgets' bills:
--     - below the 50-bill cap (MAX_BILLS in bill-due-digest.job.ts, the
--       schema's .max(50)) the stored list is complete, so the deleted
--       budget's bills are removed and totalAmount is recomputed from the
--       bills that remain; a digest left with no bills is deleted;
--     - at the cap, totalAmount also counts bills the list could not hold, so
--       the removed bills' amounts are subtracted (clamped at 0) and the
--       digest is kept even if its list is now empty, because the unlisted
--       bills may belong to other budgets.
--   "Below the cap" is tested as "fewer than 50 listed AND the listed bills
--   add up to totalAmount". For every digest the job writes that is exactly
--   the cap rule (below the cap the job lists every bill it counts). It also
--   keeps a digest this trigger already pruned at the cap (now under 50
--   listed, total still counting unlisted bills) on the subtract path, so a
--   second budget deletion cannot recompute away the unlisted bills.
--   Amounts are integer cents; the sums stay integers.
-- * Digests are locked (FOR UPDATE) before they are rewritten, so two budgets
--   deleted at the same moment cannot each rewrite the same digest from a
--   stale copy and put the other budget's bills back.
-- * No backfill: notifications already orphaned by earlier deletions are left
--   alone (L4; changing existing production rows is not authorized here).
--
-- Idempotent: safe to re-run.

CREATE OR REPLACE FUNCTION fn_notification_references_budget(
  p_type text,
  p_data jsonb,
  p_budget_id uuid
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
AS $$
  -- `p_data ? 'budgetId'` is repeated here (and not implied by the equality)
  -- so the planner can match the partial index idx_notifications_budget_id.
  --
  -- The containment value is built with a text-to-jsonb cast, not
  -- jsonb_build_object: that function is only STABLE, and an IMMUTABLE SQL
  -- function that calls a STABLE one is never inlined, which would hide both
  -- indexes from the planner. A uuid's text form is hex digits and hyphens,
  -- so it needs no JSON escaping.
  SELECT (p_data ? 'budgetId' AND p_data->>'budgetId' = p_budget_id::text)
      OR (p_type = 'bill_due_digest'
          AND (p_data->'bills') @>
              ('[{"budgetId":"' || p_budget_id::text || '"}]')::jsonb);
$$;

ALTER FUNCTION fn_notification_references_budget(text, jsonb, uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_notification_references_budget(text, jsonb, uuid) TO db_app;

COMMENT ON FUNCTION fn_notification_references_budget(text, jsonb, uuid) IS
  'True when a notification is about the budget: data.budgetId names it, or (bill_due_digest) a data.bills entry does. The single predicate used by the budget-delete trigger and the backend''s affected-user read (migration 155).';

CREATE INDEX IF NOT EXISTS idx_notifications_budget_id
  ON notifications ((data->>'budgetId'))
  WHERE data ? 'budgetId';

CREATE INDEX IF NOT EXISTS idx_notifications_digest_bills
  ON notifications USING gin ((data->'bills') jsonb_path_ops)
  WHERE type = 'bill_due_digest';

CREATE OR REPLACE FUNCTION fn_cascade_delete_notifications_on_budget_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  -- Must match MAX_BILLS in apps/backend/src/jobs/bill-due-digest.job.ts.
  c_digest_cap CONSTANT integer := 50;
  v_budget text := OLD.id::text;
  r record;
  v_kept jsonb;
  v_listed integer;
  v_listed_cents numeric;
  v_removed_cents numeric;
  v_stored_total numeric;
  v_total numeric;
BEGIN
  -- Every notification about this budget except digests, which also list
  -- other budgets' bills and are pruned below.
  DELETE FROM notifications n
  WHERE n.type <> 'bill_due_digest'
    AND fn_notification_references_budget(n.type, n.data, OLD.id);

  FOR r IN
    SELECT n.id, n.data
    FROM notifications n
    WHERE n.type = 'bill_due_digest'
      AND fn_notification_references_budget(n.type, n.data, OLD.id)
    FOR UPDATE
  LOOP
    v_listed := jsonb_array_length(r.data->'bills');
    v_stored_total := COALESCE((r.data->>'totalAmount')::numeric, 0);

    SELECT COALESCE(jsonb_agg(e.bill ORDER BY e.ord), '[]'::jsonb)
    INTO v_kept
    FROM jsonb_array_elements(r.data->'bills') WITH ORDINALITY AS e(bill, ord)
    WHERE e.bill->>'budgetId' IS DISTINCT FROM v_budget;

    SELECT
      COALESCE(SUM((b->>'amount')::numeric), 0),
      COALESCE(SUM((b->>'amount')::numeric)
                 FILTER (WHERE b->>'budgetId' = v_budget), 0)
    INTO v_listed_cents, v_removed_cents
    FROM jsonb_array_elements(r.data->'bills') AS b;

    IF v_listed < c_digest_cap AND v_listed_cents = v_stored_total THEN
      -- The list holds every bill the total counts: an emptied digest goes,
      -- otherwise the total is exactly the remaining bills.
      IF jsonb_array_length(v_kept) = 0 THEN
        DELETE FROM notifications WHERE id = r.id;
        CONTINUE;
      END IF;
      v_total := v_listed_cents - v_removed_cents;
    ELSE
      -- The total covers bills beyond the list: subtract what was removed.
      v_total := GREATEST(0, v_stored_total - v_removed_cents);
    END IF;

    UPDATE notifications
    SET data = r.data
      || jsonb_build_object('bills', v_kept, 'totalAmount', v_total)
    WHERE id = r.id;
  END LOOP;

  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_notifications_on_budget_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_notifications_on_budget_delete() TO db_app;

COMMENT ON FUNCTION fn_cascade_delete_notifications_on_budget_delete() IS
  'BEFORE DELETE on budgets: deletes every notification about the budget (fn_notification_references_budget) and prunes the budget''s bills from bill digests, recomputing the total below the 50-bill cap and subtracting at it (migration 155, L4).';

DROP TRIGGER IF EXISTS trigger_cascade_delete_notifications_on_budget_delete ON budgets;
CREATE TRIGGER trigger_cascade_delete_notifications_on_budget_delete
  BEFORE DELETE ON budgets
  FOR EACH ROW
  EXECUTE FUNCTION fn_cascade_delete_notifications_on_budget_delete();
