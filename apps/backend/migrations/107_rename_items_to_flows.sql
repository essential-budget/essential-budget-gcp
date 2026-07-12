-- ============================================================================
-- 107: Rename the budget parent at the database layer: Item -> Flow
-- ============================================================================
-- Slice 6.1 of the Flow terminology rename
-- (docs/plans/2026-07-02-flow-terminology-rename-slice-plan.md, owner-approved
-- 2026-07-11: complete rename, no dual-contract window).
--
--   Tables:  items -> flows, item_event_changes -> flow_event_changes
--   Columns: item_id -> flow_id on schedules, transactions (+ partitions),
--            transaction_hashes, flow_event_changes (+ partitions),
--            history (+ partitions), product_budget_mappings,
--            receipt_transaction_lines
--   Plus every item-named constraint, index, trigger, trigger function,
--   function body, and the v_items / v_history views.
--
-- PROTECTED (deliberately NOT renamed - not the budget parent):
--   plaid_items / plaid_items.item_id / plaid_accounts.plaid_item_id (Plaid
--   bank connections), notifications idempotency on data->>'itemId' (Plaid),
--   published_item_sets, shopping_list_items, receipt_line_items /
--   receipts.line_item_count, icon_set_items / icon_item_likes,
--   recipe_ingredients.
--
-- Method: ALTER ... RENAME everywhere (no recreate), so data, grants, and
-- ownership are preserved. On this PostgreSQL family:
--   - column renames on a partitioned root RECURSE to all partitions,
--   - constraint renames on the root RECURSE to inherited child constraints,
--   - trigger renames on the root RECURSE to child clone triggers,
--   - index renames DO NOT recurse - child indexes are renamed by the
--     catch-all loop below.
-- Renames only take ACCESS EXCLUSIVE locks briefly; there is no table
-- rewrite, so partition pruning and existing plans are unaffected (verified
-- by EXPLAIN in the dry run and integration-tests/partition-pruning-*).
--
-- Idempotent: every step is guarded, so re-running is a no-op.
--
-- ROLLBACK (manual, if ever needed): run the inverse renames
-- (flows -> items, flow_event_changes -> item_event_changes, flow_id ->
-- item_id, and re-run this file's function bodies with the old names). No
-- data is modified by this migration, so rollback is also pure renames.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.items') IS NOT NULL AND to_regclass('public.flows') IS NULL THEN
    ALTER TABLE public.items RENAME TO flows;
  END IF;
  IF to_regclass('public.item_event_changes') IS NOT NULL AND to_regclass('public.flow_event_changes') IS NULL THEN
    ALTER TABLE public.item_event_changes RENAME TO flow_event_changes;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Columns: item_id -> flow_id (root rename recurses to all partitions)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'schedules', 'transactions', 'transaction_hashes', 'flow_event_changes',
    'history', 'product_budget_mappings', 'receipt_transaction_lines'
  ] LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = tbl AND column_name = 'item_id'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I RENAME COLUMN item_id TO flow_id', tbl);
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Constraints: every item-named constraint on the affected tables
--    (roots recurse to inherited child constraints; locally-defined child
--    constraints, e.g. the per-leaf unique constraints from migration 071,
--    are renamed individually). 'item' -> 'flow' preserves name length, so
--    no identifier truncation can occur.
--
--    EXCEPTION - auto-generated NOT NULL constraint names on the PARTITIONED
--    families (flow_event_changes, transactions, history) keep their old
--    names: their partition children carry the same inherited constraints
--    under child-generated names, so a root rename cannot recurse ("does not
--    exist on child") and a child rename is rejected ("cannot rename
--    inherited constraint"). These names are catalog bookkeeping only (on
--    PostgreSQL majors before 18 they are not even cataloged as
--    constraints), are never referenced by application code, and recreating
--    them would force a full-table NOT NULL revalidation scan for zero
--    functional gain. NOT NULL names on plain tables ARE renamed.
-- ----------------------------------------------------------------------------
-- NOTE: pg_partition_tree() returns NO rows for a plain (non-partitioned)
-- table, so the affected set is built as the roots themselves UNION their
-- partition trees. The dry run caught exactly this: without the union, the
-- plain tables (flows, schedules, ...) were silently skipped.
DO $$
DECLARE
  affected oid[];
  rec RECORD;
BEGIN
  SELECT array_agg(DISTINCT relid) INTO affected FROM (
    SELECT to_regclass(u.t)::oid AS relid
    FROM unnest(ARRAY['public.flows', 'public.flow_event_changes',
                      'public.history', 'public.transactions',
                      'public.schedules', 'public.transaction_hashes',
                      'public.product_budget_mappings',
                      'public.receipt_transaction_lines']) AS u(t)
    WHERE to_regclass(u.t) IS NOT NULL
    UNION ALL
    SELECT rel.relid::oid
    FROM unnest(ARRAY['public.flow_event_changes', 'public.history',
                      'public.transactions']) AS u(t),
         LATERAL pg_partition_tree(to_regclass(u.t)) AS rel
    WHERE to_regclass(u.t) IS NOT NULL
  ) s;

  FOR rec IN
    SELECT con.conrelid::regclass::text AS tbl, con.conname AS old_name,
           replace(con.conname, 'item', 'flow') AS new_name
    FROM pg_constraint con
    JOIN pg_class rc ON rc.oid = con.conrelid
    WHERE con.conislocal
      AND con.conname LIKE '%item%'
      AND (con.contype <> 'n' OR (rc.relkind = 'r' AND NOT rc.relispartition))
      AND con.conrelid = ANY (affected)
    ORDER BY con.conrelid::regclass::text, con.conname
  LOOP
    EXECUTE format('ALTER TABLE %s RENAME CONSTRAINT %I TO %I',
                   rec.tbl, rec.old_name, rec.new_name);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Indexes: every remaining item-named index on the affected tables
--    (constraint-backed indexes were already renamed with their constraints;
--    index renames do not recurse, so this loop covers every partition leaf,
--    including the ~128-per-family auto-named child indexes).
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  affected oid[];
  rec RECORD;
BEGIN
  SELECT array_agg(DISTINCT relid) INTO affected FROM (
    SELECT to_regclass(u.t)::oid AS relid
    FROM unnest(ARRAY['public.flows', 'public.flow_event_changes',
                      'public.history', 'public.transactions',
                      'public.schedules', 'public.transaction_hashes',
                      'public.product_budget_mappings',
                      'public.receipt_transaction_lines']) AS u(t)
    WHERE to_regclass(u.t) IS NOT NULL
    UNION ALL
    SELECT rel.relid::oid
    FROM unnest(ARRAY['public.flow_event_changes', 'public.history',
                      'public.transactions']) AS u(t),
         LATERAL pg_partition_tree(to_regclass(u.t)) AS rel
    WHERE to_regclass(u.t) IS NOT NULL
  ) s;

  FOR rec IN
    SELECT i.indexrelid::regclass::text AS old_qualified,
           c.relname AS old_name,
           replace(c.relname, 'item', 'flow') AS new_name
    FROM pg_index i
    JOIN pg_class c ON c.oid = i.indexrelid
    WHERE c.relname LIKE '%item%'
      AND i.indrelid = ANY (affected)
    ORDER BY c.relname
  LOOP
    EXECUTE format('ALTER INDEX %s RENAME TO %I', rec.old_qualified, rec.new_name);
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Triggers (root renames recurse to partition clone triggers)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'tr_items_version'
             AND tgrelid = 'public.flows'::regclass) THEN
    ALTER TRIGGER tr_items_version ON public.flows RENAME TO tr_flows_version;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'update_items_updated_at'
             AND tgrelid = 'public.flows'::regclass) THEN
    ALTER TRIGGER update_items_updated_at ON public.flows RENAME TO update_flows_updated_at;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trigger_cascade_delete_changes_on_item_delete'
             AND tgrelid = 'public.flows'::regclass) THEN
    ALTER TRIGGER trigger_cascade_delete_changes_on_item_delete ON public.flows
      RENAME TO trigger_cascade_delete_changes_on_flow_delete;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trigger_cascade_delete_history_on_item_delete'
             AND tgrelid = 'public.flows'::regclass) THEN
    ALTER TRIGGER trigger_cascade_delete_history_on_item_delete ON public.flows
      RENAME TO trigger_cascade_delete_history_on_flow_delete;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trigger_cascade_delete_transactions_on_item_delete'
             AND tgrelid = 'public.flows'::regclass) THEN
    ALTER TRIGGER trigger_cascade_delete_transactions_on_item_delete ON public.flows
      RENAME TO trigger_cascade_delete_transactions_on_flow_delete;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'tr_item_event_changes_version'
             AND tgrelid = 'public.flow_event_changes'::regclass) THEN
    ALTER TRIGGER tr_item_event_changes_version ON public.flow_event_changes
      RENAME TO tr_flow_event_changes_version;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6. Trigger functions whose NAME contains item: rename (trigger bindings
--    follow the function OID), then replace the body with the new table and
--    column names. plpgsql bodies resolve identifiers at run time, so every
--    body that references the renamed objects must be replaced.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regproc('public.fn_cascade_delete_changes_on_item_delete') IS NOT NULL THEN
    ALTER FUNCTION public.fn_cascade_delete_changes_on_item_delete()
      RENAME TO fn_cascade_delete_changes_on_flow_delete;
  END IF;
  IF to_regproc('public.fn_cascade_delete_history_on_item_delete') IS NOT NULL THEN
    ALTER FUNCTION public.fn_cascade_delete_history_on_item_delete()
      RENAME TO fn_cascade_delete_history_on_flow_delete;
  END IF;
  IF to_regproc('public.fn_cascade_delete_transactions_on_item_delete') IS NOT NULL THEN
    ALTER FUNCTION public.fn_cascade_delete_transactions_on_item_delete()
      RENAME TO fn_cascade_delete_transactions_on_flow_delete;
  END IF;
END $$;

-- Flow deleted: detach its change records (SET NULL preserves history).
CREATE OR REPLACE FUNCTION public.fn_cascade_delete_changes_on_flow_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE flow_event_changes SET flow_id = NULL WHERE flow_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

-- Flow deleted: detach its history records (SET NULL preserves history).
CREATE OR REPLACE FUNCTION public.fn_cascade_delete_history_on_flow_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET flow_id = NULL WHERE flow_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

-- Flow deleted: delete its transactions.
CREATE OR REPLACE FUNCTION public.fn_cascade_delete_transactions_on_flow_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  DELETE FROM transactions WHERE flow_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION public.fn_cascade_delete_changes_on_flow_delete() OWNER TO db_owner;
ALTER FUNCTION public.fn_cascade_delete_history_on_flow_delete() OWNER TO db_owner;
ALTER FUNCTION public.fn_cascade_delete_transactions_on_flow_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_cascade_delete_changes_on_flow_delete() TO db_app;
GRANT EXECUTE ON FUNCTION public.fn_cascade_delete_history_on_flow_delete() TO db_app;
GRANT EXECUTE ON FUNCTION public.fn_cascade_delete_transactions_on_flow_delete() TO db_app;

-- ----------------------------------------------------------------------------
-- 7. Functions whose BODIES reference the renamed objects (names unchanged)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_cascade_delete_changes_on_budget_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM flow_event_changes WHERE budget_id = OLD.id;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_trigger_cascade_schedule_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Set schedule_id to NULL on partitioned tables (orphan cleanup)
  -- These records become historical/orphaned but are kept for audit
  UPDATE transactions SET schedule_id = NULL WHERE schedule_id = OLD.id;
  UPDATE history SET schedule_id = NULL WHERE schedule_id = OLD.id;
  UPDATE flow_event_changes SET schedule_id = NULL WHERE schedule_id = OLD.id;

  -- Non-partitioned tables with FK will cascade automatically via ON DELETE CASCADE

  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_set_null_on_account_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET account_id = NULL WHERE account_id = OLD.id AND budget_id = OLD.budget_id;
  UPDATE history SET transfer_to_account_id = NULL WHERE transfer_to_account_id = OLD.id AND budget_id = OLD.budget_id;
  UPDATE flow_event_changes SET account_id = NULL WHERE account_id = OLD.id AND budget_id = OLD.budget_id;
  UPDATE flow_event_changes SET transfer_to_account_id = NULL WHERE transfer_to_account_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_set_null_on_category_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET category_id = NULL WHERE category_id = OLD.id AND budget_id = OLD.budget_id;
  UPDATE flow_event_changes SET category_id = NULL WHERE category_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_validate_changes_fk_on_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: budget_id % does not exist in budgets', NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM flows WHERE id = NEW.flow_id AND budget_id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: flow_id % does not exist in budget %', NEW.flow_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NEW.account_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM accounts WHERE id = NEW.account_id AND budget_id = NEW.budget_id
  ) THEN
    RAISE EXCEPTION 'Foreign key violation: account_id % does not exist in budget %', NEW.account_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM categories WHERE id = NEW.category_id AND budget_id = NEW.budget_id
  ) THEN
    RAISE EXCEPTION 'Foreign key violation: category_id % does not exist in budget %', NEW.category_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NEW.transfer_to_account_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM accounts WHERE id = NEW.transfer_to_account_id AND budget_id = NEW.budget_id
  ) THEN
    RAISE EXCEPTION 'Foreign key violation: transfer_to_account_id % does not exist in budget %', NEW.transfer_to_account_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_validate_history_fk_on_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: budget_id % does not exist in budgets', NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM flows WHERE id = NEW.flow_id AND budget_id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: flow_id % does not exist in budget %', NEW.flow_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NEW.account_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM accounts WHERE id = NEW.account_id AND budget_id = NEW.budget_id
  ) THEN
    RAISE EXCEPTION 'Foreign key violation: account_id % does not exist in budget %', NEW.account_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM categories WHERE id = NEW.category_id AND budget_id = NEW.budget_id
  ) THEN
    RAISE EXCEPTION 'Foreign key violation: category_id % does not exist in budget %', NEW.category_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NEW.transfer_to_account_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM accounts WHERE id = NEW.transfer_to_account_id AND budget_id = NEW.budget_id
  ) THEN
    RAISE EXCEPTION 'Foreign key violation: transfer_to_account_id % does not exist in budget %', NEW.transfer_to_account_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NEW.change_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM flow_event_changes WHERE id = NEW.change_id AND budget_id = NEW.budget_id
  ) THEN
    RAISE EXCEPTION 'Foreign key violation: change_id % does not exist in budget %', NEW.change_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_validate_transactions_fk_on_insert()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: budget_id % does not exist in budgets', NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM flows WHERE id = NEW.flow_id AND budget_id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: flow_id % does not exist in budget %', NEW.flow_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NEW.history_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM history WHERE id = NEW.history_id AND budget_id = NEW.budget_id
  ) THEN
    RAISE EXCEPTION 'Foreign key violation: history_id % does not exist in budget %', NEW.history_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_trigger_transactions_set_budget_id()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- If budget_id not provided, resolve from the flow
  IF NEW.budget_id IS NULL THEN
    SELECT budget_id INTO NEW.budget_id
    FROM flows
    WHERE id = NEW.flow_id;

    IF NEW.budget_id IS NULL THEN
      RAISE EXCEPTION 'Cannot resolve budget_id for flow_id %', NEW.flow_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Resource-limit check: the 'items' resource KEY renames to 'flows' in
-- lockstep with its only caller (apps/backend/src/utils/resource-limits.ts).
CREATE OR REPLACE FUNCTION public.fn_check_resource_count(p_budget_id uuid, p_resource text)
RETURNS TABLE(allowed boolean, current_count integer, max_count integer)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_count int;
  v_max int := 250;
BEGIN
  -- Note: RLS (budget access) is enforced by requireBudgetAccess middleware
  -- before this function is called. No redundant check here.

  IF p_resource = 'accounts' THEN
    SELECT COUNT(*)::int INTO v_count
    FROM accounts
    WHERE budget_id = p_budget_id;
  ELSIF p_resource = 'categories' THEN
    SELECT COUNT(*)::int INTO v_count
    FROM categories
    WHERE budget_id = p_budget_id;
  ELSIF p_resource = 'flows' THEN
    SELECT COUNT(*)::int INTO v_count
    FROM flows
    WHERE budget_id = p_budget_id;
  ELSE
    RAISE EXCEPTION 'Unknown resource type: %', p_resource;
  END IF;

  RETURN QUERY SELECT (v_count < v_max), v_count, v_max;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_cleanup_private_content_on_user_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Delete budgets where this user is the ONLY owner
  -- This must happen BEFORE the user is deleted (while budget_access still has their rows)
  -- The cascade will automatically delete all child data (accounts, categories, flows, etc.)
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

-- ----------------------------------------------------------------------------
-- 8. Functions whose RESULT COLUMNS or PARAMETER NAMES contain item.
--    CREATE OR REPLACE cannot rename OUT columns or parameters, so these are
--    dropped and recreated (ownership + grants re-established below).
-- ----------------------------------------------------------------------------

-- 8a. fn_search_history: output columns item_id -> flow_id, chg_item_id ->
--     chg_flow_id; body joins flow_event_changes.
DROP FUNCTION IF EXISTS public.fn_search_history(uuid, uuid, text, text, text, integer, integer);
CREATE FUNCTION public.fn_search_history(
  p_user_id uuid,
  p_budget_id uuid,
  p_search_text text,
  p_timezone text DEFAULT 'UTC'::text,
  p_status text DEFAULT NULL::text,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
)
RETURNS TABLE(
  id uuid, status character, created_at timestamp with time zone, due_date date,
  pay_on_date date, name text, description text, amount integer,
  budgeted_amount integer, track_actuals boolean, paid_date date, budget_id uuid,
  flow_id uuid, schedule_id uuid, "position" integer, account_id uuid,
  account_name text, category_id uuid, category_type character,
  category_name text, icon_name text, palette_index smallint, is_income boolean,
  is_subcategory boolean, schedule_hash text, account_hash text,
  category_hash text, transaction_hash text, change_id uuid, chg_id uuid,
  chg_budget_id uuid, chg_flow_id uuid, chg_position integer, chg_name text,
  chg_description text, chg_amount integer, chg_pay_on_date date,
  chg_paid_date date, chg_sort_order numeric
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  normalized_query TEXT;
BEGIN
  normalized_query := regexp_replace(p_search_text, '^\$', '', 'g');
  normalized_query := regexp_replace(normalized_query, '^0+', '', 'g');

  RETURN QUERY
  SELECT
    h.id,
    h.status,
    h.created_at,
    h.due_date,
    h.pay_on_date,
    h.name,
    h.description,
    h.amount,
    h.budgeted_amount,
    h.track_actuals,
    h.paid_date,
    h.budget_id,
    h.flow_id,
    h.schedule_id,
    h.position,
    h.account_id,
    h.account_name,
    h.category_id,
    h.category_type,
    h.category_name,
    h.icon_name,
    h.palette_index,
    (h.category_type = 'I') AS is_income,
    (h.category_parent_id IS NOT NULL) AS is_subcategory,
    h.schedule_hash,
    h.account_hash,
    h.category_hash,
    h.transaction_hash,
    h.change_id,
    c.id AS chg_id,
    c.budget_id AS chg_budget_id,
    c.flow_id AS chg_flow_id,
    c.position AS chg_position,
    c.name AS chg_name,
    c.description AS chg_description,
    c.amount AS chg_amount,
    c.pay_on_date AS chg_pay_on_date,
    c.paid_date AS chg_paid_date,
    c.sort_order AS chg_sort_order
  FROM history h
  LEFT JOIN flow_event_changes c ON h.change_id = c.id AND c.budget_id = p_budget_id
  WHERE h.budget_id = p_budget_id
    AND (p_status IS NULL OR h.status = p_status)
    AND (
      h.search_vector @@ websearch_to_tsquery('english', normalized_query)
      OR
      h.search_text ILIKE '%' || p_search_text || '%'
    )
  ORDER BY h.created_at DESC, h.id
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;
ALTER FUNCTION public.fn_search_history(uuid, uuid, text, text, text, integer, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_search_history(uuid, uuid, text, text, text, integer, integer) TO db_app;

-- 8b. fn_transaction_hash_exists: parameter p_item_id -> p_flow_id.
DROP FUNCTION IF EXISTS public.fn_transaction_hash_exists(uuid, character varying);
CREATE FUNCTION public.fn_transaction_hash_exists(p_flow_id uuid, p_hash character varying)
RETURNS boolean
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN EXISTS(
    SELECT 1 FROM transaction_hashes
    WHERE flow_id = p_flow_id AND hash = p_hash
  );
END;
$$;
ALTER FUNCTION public.fn_transaction_hash_exists(uuid, character varying) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_transaction_hash_exists(uuid, character varying) TO db_app;

-- 8c. admin_new_user_counts: output columns items -> flows,
--     item_event_changes -> flow_event_changes (history_items keeps its name:
--     it counts history ENTRIES, the generic sense, not the budget parent).
DROP FUNCTION IF EXISTS public.admin_new_user_counts(text);
CREATE FUNCTION public.admin_new_user_counts(time_period text DEFAULT 'month'::text)
RETURNS TABLE(
  id uuid, created_at timestamp with time zone, last_login timestamp with time zone,
  timezone text, budgets_owned bigint, accounts bigint, categories bigint,
  flows bigint, flow_event_changes bigint, history_items bigint,
  icon_sets bigint, icons bigint, themes bigint
)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  cutoff_time TIMESTAMPTZ;
BEGIN
  cutoff_time := CASE time_period
    WHEN 'day' THEN NOW() - INTERVAL '1 day'
    WHEN 'week' THEN NOW() - INTERVAL '7 days'
    WHEN 'month' THEN NOW() - INTERVAL '30 days'
    WHEN 'year' THEN NOW() - INTERVAL '365 days'
    WHEN 'all' THEN '1970-01-01'::TIMESTAMPTZ
    ELSE NOW() - INTERVAL '30 days'
  END;

  RETURN QUERY
  WITH owned_budgets AS (
    SELECT ba.shared_with_user_id AS user_id, ba.budget_id
    FROM budget_access ba
    WHERE ba.permission = 'owner'
      AND ba.accepted_at IS NOT NULL
  )
  SELECT
    u.id,
    u.created_at,
    u.last_login,
    us.timezone::TEXT,
    (SELECT COUNT(*) FROM owned_budgets ob WHERE ob.user_id = u.id)::BIGINT AS budgets_owned,
    (SELECT COUNT(*) FROM accounts ac JOIN owned_budgets ob ON ac.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS accounts,
    (SELECT COUNT(*) FROM categories cat JOIN owned_budgets ob ON cat.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS categories,
    (SELECT COUNT(*) FROM flows fl JOIN owned_budgets ob ON fl.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS flows,
    (SELECT COUNT(*) FROM flow_event_changes fec JOIN owned_budgets ob ON fec.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS flow_event_changes,
    (SELECT COUNT(*) FROM history h JOIN owned_budgets ob ON h.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS history_items,
    (SELECT COUNT(*) FROM icon_sets s WHERE s.creator_id = u.id)::BIGINT AS icon_sets,
    (SELECT COUNT(*) FROM icon_set_items isi JOIN icon_sets s ON isi.icon_set_id = s.id WHERE s.creator_id = u.id)::BIGINT AS icons,
    (SELECT COUNT(*) FROM user_themes t WHERE t.user_id = u.id)::BIGINT AS themes
  FROM users u
  LEFT JOIN user_settings us ON us.user_id = u.id
  WHERE u.created_at > cutoff_time
    AND u.email NOT IN (
      'owner@example.com', 'owner@example.com', 'owner@example.com',
      'redacted@example.com', 'redacted@example.com',
      'owner@example.com', 'redacted@example.com'
    )
  ORDER BY u.created_at DESC;
END;
$$;
ALTER FUNCTION public.admin_new_user_counts(text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.admin_new_user_counts(text) TO db_app;

-- ----------------------------------------------------------------------------
-- 9. Views. View bodies track table/column renames by OID automatically, so
--    only the view NAME and the item-named OUTPUT aliases need updating.
--    "itmHash" aliases history.schedule_hash; it becomes "schHash" to match
--    the live wire name for that column.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.v_items') IS NOT NULL AND to_regclass('public.v_flows') IS NULL THEN
    ALTER VIEW public.v_items RENAME TO v_flows;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'v_history' AND column_name = 'itmId'
  ) THEN
    ALTER VIEW public.v_history RENAME COLUMN "itmId" TO "flowId";
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'v_history' AND column_name = 'itmHash'
  ) THEN
    ALTER VIEW public.v_history RENAME COLUMN "itmHash" TO "schHash";
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 10. Table comments that still speak Item
-- ----------------------------------------------------------------------------
COMMENT ON TABLE public.flow_event_changes IS
  'Partitioned table for flow event changes. Level 1: in_history (hot/cold). Level 2: budget_id hash (128 sub-partitions for archived).';
COMMENT ON TABLE public.history IS
  'Partitioned table for resolved/deleted budget flow events. Hash partitioned by budget_id into 128 partitions for query performance at scale.';

-- ----------------------------------------------------------------------------
-- 11. Self-verification: fail the migration (and roll back the transaction)
--     if any rename was missed or a protected object was touched.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  affected oid[];
  leftover TEXT;
  archived_leaves INT;
BEGIN
  -- Roots UNION their partition trees (pg_partition_tree alone returns no
  -- rows for plain tables; see the section-3 note)
  SELECT array_agg(DISTINCT relid) INTO affected FROM (
    SELECT to_regclass(u.t)::oid AS relid
    FROM unnest(ARRAY['public.flows', 'public.flow_event_changes',
                      'public.history', 'public.transactions',
                      'public.schedules', 'public.transaction_hashes',
                      'public.product_budget_mappings',
                      'public.receipt_transaction_lines']) AS u(t)
    WHERE to_regclass(u.t) IS NOT NULL
    UNION ALL
    SELECT rel.relid::oid
    FROM unnest(ARRAY['public.flow_event_changes', 'public.history',
                      'public.transactions']) AS u(t),
         LATERAL pg_partition_tree(to_regclass(u.t)) AS rel
    WHERE to_regclass(u.t) IS NOT NULL
  ) s;

  -- Renamed objects exist; old names are gone
  IF to_regclass('public.flows') IS NULL OR to_regclass('public.items') IS NOT NULL THEN
    RAISE EXCEPTION 'items -> flows table rename incomplete';
  END IF;
  IF to_regclass('public.flow_event_changes') IS NULL OR to_regclass('public.item_event_changes') IS NOT NULL THEN
    RAISE EXCEPTION 'item_event_changes -> flow_event_changes table rename incomplete';
  END IF;
  IF to_regclass('public.v_flows') IS NULL OR to_regclass('public.v_items') IS NOT NULL THEN
    RAISE EXCEPTION 'v_items -> v_flows view rename incomplete';
  END IF;

  -- No item_id column remains on any affected table (partitions included)
  SELECT string_agg(format('%s.%s', table_name, column_name), ', ') INTO leftover
  FROM information_schema.columns
  WHERE table_schema = 'public' AND column_name = 'item_id'
    AND table_name NOT IN ('plaid_items');  -- Plaid bank connections: protected
  IF leftover IS NOT NULL THEN
    RAISE EXCEPTION 'item_id columns remain: %', leftover;
  END IF;

  -- No item-named constraint/index/trigger remains on the affected tables
  -- (NOT NULL bookkeeping names on the partitioned families are exempt; see
  -- the section-3 note)
  SELECT string_agg(nm, ', ') INTO leftover FROM (
    SELECT con.conname AS nm
    FROM pg_constraint con
    JOIN pg_class rc ON rc.oid = con.conrelid
    WHERE con.conname LIKE '%item%'
      AND (con.contype <> 'n' OR (rc.relkind = 'r' AND NOT rc.relispartition))
      AND con.conrelid = ANY (affected)
    UNION ALL
    SELECT c.relname
    FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
    WHERE c.relname LIKE '%item%'
      AND i.indrelid = ANY (affected)
    UNION ALL
    SELECT t.tgname
    FROM pg_trigger t
    WHERE NOT t.tgisinternal AND t.tgname LIKE '%item%'
      AND t.tgrelid = ANY (affected)
  ) leftovers;
  IF leftover IS NOT NULL THEN
    RAISE EXCEPTION 'item-named schema objects remain on renamed tables: %', leftover;
  END IF;

  -- Partition tree intact: flow_event_changes keeps its 128 archived leaves
  SELECT COUNT(*) INTO archived_leaves
  FROM pg_partition_tree('public.changes_archived'::regclass)
  WHERE isleaf;
  IF archived_leaves <> 128 THEN
    RAISE EXCEPTION 'changes_archived expected 128 leaves, found %', archived_leaves;
  END IF;

  -- Protected item-vocabulary objects survived
  IF to_regclass('public.plaid_items') IS NULL
     OR to_regclass('public.published_item_sets') IS NULL
     OR to_regclass('public.shopping_list_items') IS NULL
     OR to_regclass('public.receipt_line_items') IS NULL
     OR to_regclass('public.icon_set_items') IS NULL
     OR to_regclass('public.icon_item_likes') IS NULL
     OR to_regclass('public.recipe_ingredients') IS NULL THEN
    RAISE EXCEPTION 'a protected item-vocabulary table is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'plaid_items' AND column_name = 'item_id'
  ) THEN
    RAISE EXCEPTION 'plaid_items.item_id (Plaid bank connection id) must not be renamed';
  END IF;
END $$;
