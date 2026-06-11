-- ============================================================================
-- 071: PARTITION PRUNING FOR INTEGRITY TRIGGERS + MISSING INDEXES
-- ============================================================================
-- Findings D-H1, D-H2, D-H3, D-M1, D-M2, D-M3, D-M4, D-M5
-- (docs/code-reviews/2026-06-10-performance-review.md).
--
-- history is HASH(budget_id) x128; transactions and item_event_changes are
-- LIST(in_history) -> HASH(budget_id) x128. The 010/045 trigger statements
-- carry no budget_id qual, so every delete/undo path scans 128-129 leaves.
-- Adding "budget_id = OLD.budget_id" prunes to 1 leaf (history) or 2 leaves
-- (active + one archived hash leaf).
--
-- Safety: the scoping is only equivalent if no row ever references a parent
-- in a different budget. Every server write path preserves that invariant,
-- but POST /changes accepts client ids without budget validation, so this
-- migration (1) repairs any pre-existing cross-budget rows and (2) hardens
-- the BEFORE INSERT validators to enforce budget match from now on. The
-- hardened validators also gain pruning on their own partitioned-table
-- probes (change_id, history_id).
--
-- Idempotent throughout. Latest function bases: 045 for the two item-delete
-- SET NULL functions, 010 for everything else. Trigger objects are untouched
-- (CREATE OR REPLACE FUNCTION preserves them).
-- ============================================================================

-- ============================================================================
-- PART 1: ONE-TIME REPAIR OF CROSS-BUDGET REFERENCES (expected: 0 rows each)
-- ============================================================================

UPDATE history h SET item_id = NULL
FROM items i
WHERE h.item_id = i.id AND i.budget_id <> h.budget_id;

UPDATE history h SET account_id = NULL
FROM accounts a
WHERE h.account_id = a.id AND a.budget_id <> h.budget_id;

UPDATE history h SET transfer_to_account_id = NULL
FROM accounts a
WHERE h.transfer_to_account_id = a.id AND a.budget_id <> h.budget_id;

UPDATE history h SET category_id = NULL
FROM categories c
WHERE h.category_id = c.id AND c.budget_id <> h.budget_id;

UPDATE history h SET change_id = NULL
FROM item_event_changes c
WHERE h.change_id = c.id AND c.budget_id <> h.budget_id;

UPDATE item_event_changes ch SET item_id = NULL
FROM items i
WHERE ch.item_id = i.id AND i.budget_id <> ch.budget_id;

UPDATE item_event_changes ch SET account_id = NULL
FROM accounts a
WHERE ch.account_id = a.id AND a.budget_id <> ch.budget_id;

UPDATE item_event_changes ch SET transfer_to_account_id = NULL
FROM accounts a
WHERE ch.transfer_to_account_id = a.id AND a.budget_id <> ch.budget_id;

UPDATE item_event_changes ch SET category_id = NULL
FROM categories c
WHERE ch.category_id = c.id AND c.budget_id <> ch.budget_id;

-- transactions whose item or history lives in another budget are
-- definitionally corrupt (budget_id is denormalized from items.budget_id)
-- and unreachable by any budget-scoped query: remove them.
DELETE FROM transactions t
USING items i
WHERE t.item_id = i.id AND i.budget_id <> t.budget_id;

DELETE FROM transactions t
USING history h
WHERE t.history_id = h.id AND h.budget_id <> t.budget_id;

-- ============================================================================
-- PART 2: HARDENED INSERT VALIDATION (base: 010 PART 1)
-- ============================================================================
-- Change vs 010: every referenced row must belong to NEW.budget_id. Closes
-- the POST /changes cross-budget hole; prunes the change_id / history_id
-- probes (129 -> 2 and 128 -> 1 leaves per insert).

CREATE OR REPLACE FUNCTION fn_validate_history_fk_on_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: budget_id % does not exist in budgets', NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM items WHERE id = NEW.item_id AND budget_id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: item_id % does not exist in budget %', NEW.item_id, NEW.budget_id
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
    SELECT 1 FROM item_event_changes WHERE id = NEW.change_id AND budget_id = NEW.budget_id
  ) THEN
    RAISE EXCEPTION 'Foreign key violation: change_id % does not exist in budget %', NEW.change_id, NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  RETURN NEW;
END;
$$;

ALTER FUNCTION fn_validate_history_fk_on_insert() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_validate_history_fk_on_insert() TO db_app;
COMMENT ON FUNCTION fn_validate_history_fk_on_insert IS
  'Validates all FK references (same-budget) before inserting into history. Partitioned tables cannot have these FK constraints.';

CREATE OR REPLACE FUNCTION fn_validate_changes_fk_on_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: budget_id % does not exist in budgets', NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM items WHERE id = NEW.item_id AND budget_id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: item_id % does not exist in budget %', NEW.item_id, NEW.budget_id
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

ALTER FUNCTION fn_validate_changes_fk_on_insert() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_validate_changes_fk_on_insert() TO db_app;
COMMENT ON FUNCTION fn_validate_changes_fk_on_insert IS
  'Validates all FK references (same-budget) before inserting into item_event_changes.';

CREATE OR REPLACE FUNCTION fn_validate_transactions_fk_on_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: budget_id % does not exist in budgets', NEW.budget_id
      USING ERRCODE = '23503';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM items WHERE id = NEW.item_id AND budget_id = NEW.budget_id) THEN
    RAISE EXCEPTION 'Foreign key violation: item_id % does not exist in budget %', NEW.item_id, NEW.budget_id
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

ALTER FUNCTION fn_validate_transactions_fk_on_insert() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_validate_transactions_fk_on_insert() TO db_app;
COMMENT ON FUNCTION fn_validate_transactions_fk_on_insert IS
  'Validates all FK references (same-budget) before inserting into transactions.';

-- ============================================================================
-- PART 3: BUDGET-SCOPED CASCADE / SET NULL TRIGGERS
-- ============================================================================
-- Bodies identical to the latest definitions (045 for the two item-delete
-- SET NULL functions, 010 for the rest) except for the added
-- "AND budget_id = OLD.budget_id" quals.

-- D-H1: history delete -> cascade delete archived transactions (base 010:306)
CREATE OR REPLACE FUNCTION fn_cascade_delete_transactions_on_history_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  DELETE FROM transactions WHERE history_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_transactions_on_history_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_transactions_on_history_delete() TO db_app;

-- 045 base: item delete -> preserve history, detach item reference
CREATE OR REPLACE FUNCTION fn_cascade_delete_history_on_item_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET item_id = NULL WHERE item_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_history_on_item_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_history_on_item_delete() TO db_app;

-- 045 base: item delete -> preserve change records, detach item reference
CREATE OR REPLACE FUNCTION fn_cascade_delete_changes_on_item_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE item_event_changes SET item_id = NULL WHERE item_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_changes_on_item_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_changes_on_item_delete() TO db_app;

-- 010 base: item delete -> delete the item's transactions
CREATE OR REPLACE FUNCTION fn_cascade_delete_transactions_on_item_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  DELETE FROM transactions WHERE item_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_cascade_delete_transactions_on_item_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_cascade_delete_transactions_on_item_delete() TO db_app;

-- D-H2: account delete -> null references in history and changes (base 010:340)
CREATE OR REPLACE FUNCTION fn_set_null_on_account_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET account_id = NULL WHERE account_id = OLD.id AND budget_id = OLD.budget_id;
  UPDATE history SET transfer_to_account_id = NULL WHERE transfer_to_account_id = OLD.id AND budget_id = OLD.budget_id;
  UPDATE item_event_changes SET account_id = NULL WHERE account_id = OLD.id AND budget_id = OLD.budget_id;
  UPDATE item_event_changes SET transfer_to_account_id = NULL WHERE transfer_to_account_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_set_null_on_account_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_set_null_on_account_delete() TO db_app;

-- D-H2: category delete (base 010:367)
CREATE OR REPLACE FUNCTION fn_set_null_on_category_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET category_id = NULL WHERE category_id = OLD.id AND budget_id = OLD.budget_id;
  UPDATE item_event_changes SET category_id = NULL WHERE category_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_set_null_on_category_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_set_null_on_category_delete() TO db_app;

-- D-H2: change delete -> null history.change_id (base 010:392)
CREATE OR REPLACE FUNCTION fn_set_null_on_changes_delete()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM budgets WHERE id = OLD.budget_id) THEN
    RETURN OLD;
  END IF;
  UPDATE history SET change_id = NULL WHERE change_id = OLD.id AND budget_id = OLD.budget_id;
  RETURN OLD;
END;
$$;

ALTER FUNCTION fn_set_null_on_changes_delete() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_set_null_on_changes_delete() TO db_app;

-- ============================================================================
-- PART 4: D-M4 / D-M5 - DROP REDUNDANT FK ACTIONS (triggers are the single
-- mechanism; FK actions are per-leaf and can never prune by budget)
-- ============================================================================

ALTER TABLE history DROP CONSTRAINT IF EXISTS history_item_id_fkey;
ALTER TABLE item_event_changes DROP CONSTRAINT IF EXISTS item_event_changes_item_id_fkey;

-- fk_changes_active_item is ON DELETE CASCADE and contradicts 045's
-- preserve-changes semantics; it was only masked by BEFORE-trigger ordering.
ALTER TABLE changes_active DROP CONSTRAINT IF EXISTS fk_changes_active_item;
ALTER TABLE changes_active DROP CONSTRAINT IF EXISTS fk_changes_active_account;
ALTER TABLE changes_active DROP CONSTRAINT IF EXISTS fk_changes_active_category;
ALTER TABLE changes_active DROP CONSTRAINT IF EXISTS fk_changes_active_xfr_account;

-- Kept deliberately: fk_tx_active_item / fk_tx_active_budget (CASCADE matches
-- trigger semantics, probes indexed, retains insert integrity on the hot
-- active partition); budget-delete FKs and triggers.

-- ============================================================================
-- PART 5: INDEXES
-- ============================================================================

-- D-H3: schedules are deleted on every item schedule edit; the CASCADE on
-- transaction_hashes.schedule_id currently seq-scans the global table.
CREATE INDEX IF NOT EXISTS idx_transaction_hashes_schedule_id
  ON transaction_hashes (schedule_id);

-- D-M2: chart date-range query filters and orders on
-- COALESCE(pay_on_date, due_date) for status 'R'.
CREATE INDEX IF NOT EXISTS idx_history_budget_payon_due
  ON history (budget_id, (COALESCE(pay_on_date, due_date)))
  WHERE status = 'R';

-- D-M3: make the ILIKE arm of fn_search_history indexable. pg_trgm is
-- already installed by 001 (no-op here).
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS idx_history_search_text_trgm
  ON history USING gin (search_text gin_trgm_ops);

-- D-H1 companion: transactions_active has no history_id index. Active rows
-- with non-null history_id are transient, so this partial index stays
-- near-empty and makes the active-leaf probe of the history-delete trigger O(1).
CREATE INDEX IF NOT EXISTS idx_tx_active_history
  ON transactions_active (history_id)
  WHERE history_id IS NOT NULL;

-- ============================================================================
-- PART 6: D-M1 - fn_search_history with pruned change join
-- ============================================================================
-- Base: 036_fix_history_search_sort.sql (latest definition). Identical except
-- "AND c.budget_id = p_budget_id" on the LEFT JOIN.

CREATE OR REPLACE FUNCTION public.fn_search_history(p_user_id uuid, p_budget_id uuid, p_search_text text, p_timezone text DEFAULT 'UTC'::text, p_status text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0) RETURNS TABLE(id uuid, status character, created_at timestamp with time zone, due_date date, pay_on_date date, name text, description text, amount integer, budgeted_amount integer, track_actuals boolean, paid_date date, budget_id uuid, item_id uuid, schedule_id uuid, "position" integer, account_id uuid, account_name text, category_id uuid, category_type character, category_name text, icon_name text, palette_index smallint, is_income boolean, is_subcategory boolean, schedule_hash text, account_hash text, category_hash text, transaction_hash text, change_id uuid, chg_id uuid, chg_budget_id uuid, chg_item_id uuid, chg_position integer, chg_name text, chg_description text, chg_amount integer, chg_pay_on_date date, chg_paid_date date, chg_sort_order numeric)
    LANGUAGE plpgsql STABLE
    AS $_$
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
    h.item_id,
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
    c.item_id AS chg_item_id,
    c.position AS chg_position,
    c.name AS chg_name,
    c.description AS chg_description,
    c.amount AS chg_amount,
    c.pay_on_date AS chg_pay_on_date,
    c.paid_date AS chg_paid_date,
    c.sort_order AS chg_sort_order
  FROM history h
  LEFT JOIN item_event_changes c ON h.change_id = c.id AND c.budget_id = p_budget_id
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
$_$;

ALTER FUNCTION public.fn_search_history(uuid, uuid, text, text, text, integer, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_search_history(uuid, uuid, text, text, text, integer, integer) TO db_app;
