-- ============================================================================
-- FIX fn_search_history COLUMN NAME BUG
-- ============================================================================
-- Problem: fn_search_history references 'h.search_text_vector' but the
-- actual column in the history table is 'search_vector'.
--
-- Error: "column h.search_text_vector does not exist"
--
-- Root cause: Migrations 026 and 069 incorrectly referenced search_text_vector
-- instead of search_vector (the column defined in migrations 002 and 016).
-- ============================================================================

DROP FUNCTION IF EXISTS fn_search_history(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION fn_search_history(
  p_user_id UUID,
  p_budget_id UUID,
  p_search_text TEXT,
  p_timezone TEXT DEFAULT 'UTC',
  p_status TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  status CHAR(1),
  created_at TIMESTAMPTZ,
  due_date DATE,
  name TEXT,
  description TEXT,
  amount INTEGER,
  budgeted_amount INTEGER,
  paid_date DATE,
  budget_id UUID,
  item_id UUID,
  schedule_id UUID,
  "position" INTEGER,
  account_id UUID,
  account_name TEXT,
  category_id UUID,
  category_type CHAR(1),
  category_name TEXT,
  icon_name TEXT,
  palette_index SMALLINT,
  is_income BOOLEAN,
  is_subcategory BOOLEAN,
  schedule_hash TEXT,
  account_hash TEXT,
  category_hash TEXT,
  transaction_hash TEXT,
  change_id UUID,
  chg_id UUID,
  chg_budget_id UUID,
  chg_item_id UUID,
  chg_position INTEGER,
  chg_name TEXT,
  chg_description TEXT,
  chg_amount INTEGER,
  chg_pay_on_date DATE,
  chg_paid_date DATE,
  chg_sort_order NUMERIC(15, 8)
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
    h.name,
    h.description,
    h.amount,
    h.budgeted_amount,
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
      -- FIX: Use correct column name 'search_vector' instead of 'search_text_vector'
      h.search_vector @@ websearch_to_tsquery('english', normalized_query)
      OR
      h.search_text ILIKE '%' || p_search_text || '%'
    )
  ORDER BY
    -- FIX: Use correct column name 'search_vector' instead of 'search_text_vector'
    ts_rank(h.search_vector, websearch_to_tsquery('english', normalized_query)) DESC,
    h.created_at DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;

ALTER FUNCTION fn_search_history(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_history(UUID, UUID, TEXT, TEXT, TEXT, INTEGER, INTEGER) TO db_app;
