-- Fix history search to support partial/prefix matching and optimize for scalability
-- Updates fn_search_history to use prefix matching and avoid expensive vector concatenation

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
  "position" INTEGER,
  account_id UUID,
  account_name TEXT,
  category_id UUID,
  category_type CHAR(1),
  category_name TEXT,
  foreground_color TEXT,
  background_color TEXT,
  icon_name TEXT,
  item_hash TEXT,
  account_hash TEXT,
  category_hash TEXT,
  transaction_hash TEXT,
  change_id UUID,
  -- Change data fields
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
  ts_query tsquery;
BEGIN
  -- Verify user has access to this budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'view') THEN
    RAISE EXCEPTION 'User does not have access to this budget';
  END IF;

  -- Convert search text to tsquery
  -- 1. Try standard websearch (handles quotes, logic)
  ts_query := websearch_to_tsquery('english', p_search_text);

  -- 2. If simple alphanumeric query, try prefix matching to support "search as you type"
  -- Only apply if query contains only letters, numbers, spaces, dots, dashes, underscores, currency symbols
  IF p_search_text ~ '^[a-zA-Z0-9\s\.\-\_\$]+$' AND trim(p_search_text) <> '' THEN
    DECLARE
      prefix_query text;
    BEGIN
      -- Split by space, append :* to each term, join with &
      -- This treats "Ren Sty" as "Ren:* & Sty:*" (matches "Rental Style")
      SELECT string_agg(token || ':*', ' & ') INTO prefix_query
      FROM unnest(regexp_split_to_array(trim(p_search_text), '\s+')) AS token;
      
      IF prefix_query IS NOT NULL AND prefix_query <> '' THEN
        -- Combine with OR: strict match OR prefix match
        -- This ensures we match exact words found by dictionary AND partial words
        -- If websearch returns empty (e.g. stop words), we still rely on prefix search
        IF ts_query IS NULL OR ts_query::text = '' THEN
           ts_query := to_tsquery('english', prefix_query);
        ELSE
           ts_query := ts_query || to_tsquery('english', prefix_query);
        END IF;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- If to_tsquery fails (e.g. syntax error), ignore and stick to websearch_to_tsquery
      NULL;
    END;
  END IF;

  -- Return matching history items with change data in a single query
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
    h."position",
    h.account_id,
    h.account_name,
    h.category_id,
    h.category_type,
    h.category_name,
    h.foreground_color,
    h.background_color,
    h.icon_name,
    h.item_hash,
    h.account_hash,
    h.category_hash,
    h.transaction_hash,
    h.change_id,
    c.id as chg_id,
    c.budget_id as chg_budget_id,
    c.item_id as chg_item_id,
    c."position" as chg_position,
    c.name as chg_name,
    c.description as chg_description,
    c.amount as chg_amount,
    c.pay_on_date as chg_pay_on_date,
    c.paid_date as chg_paid_date,
    c.sort_order as chg_sort_order
  FROM history h
  LEFT JOIN item_event_changes c ON h.change_id = c.id
  WHERE h.budget_id = p_budget_id
    AND (
      -- Full-text search: Use OR logic instead of concatenation for scalability
      -- This allows short-circuiting: if text matches stored vector, date formatting is skipped
      h.search_vector @@ ts_query
      OR
      to_tsvector('english',
        to_char(h.created_at AT TIME ZONE p_timezone, 'YYYY-MM-DD') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'Mon DD, YYYY') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'Month DD, YYYY') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'YYYY') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'Mon') || ' ' ||
        to_char(h.created_at AT TIME ZONE p_timezone, 'Month')
      ) @@ ts_query
    )
    AND (p_status IS NULL OR h.status = p_status)
  ORDER BY
    h.created_at DESC  -- Always sort by date descending, not by search relevance
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;