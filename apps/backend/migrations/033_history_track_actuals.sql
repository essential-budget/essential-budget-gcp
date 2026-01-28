-- Add track_actuals flag to history table
-- This denormalizes the item's transaction tracking flag so charts can
-- distinguish tracked items (display budgeted amount) from non-tracked items
-- (display actual/modified amount) when rendering resolved events.
-- Adding to the partitioned parent table cascades to all partitions.

ALTER TABLE history ADD COLUMN IF NOT EXISTS track_actuals boolean DEFAULT false;

-- Recreate fn_search_history to include track_actuals and pay_on_date columns
DROP FUNCTION IF EXISTS public.fn_search_history(uuid, uuid, text, text, text, integer, integer);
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
  LEFT JOIN item_event_changes c ON h.change_id = c.id
  WHERE h.budget_id = p_budget_id
    AND (p_status IS NULL OR h.status = p_status)
    AND (
      h.search_vector @@ websearch_to_tsquery('english', normalized_query)
      OR
      h.search_text ILIKE '%' || p_search_text || '%'
    )
  ORDER BY
    ts_rank(h.search_vector, websearch_to_tsquery('english', normalized_query)) DESC,
    h.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$_$;

ALTER FUNCTION public.fn_search_history(uuid, uuid, text, text, text, integer, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_search_history(uuid, uuid, text, text, text, integer, integer) TO db_app;
