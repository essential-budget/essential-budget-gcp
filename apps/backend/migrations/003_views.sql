-- ============================================================================
-- VIEWS FOR READ OPERATIONS WITH FIELD MAPPINGS
-- ============================================================================
-- These views map PostgreSQL snake_case columns to frontend abbreviated camelCase fields.
-- All read operations should use these views to ensure consistent field names.

-- View for users with all related data and field mappings
CREATE OR REPLACE VIEW v_users AS
SELECT
  u.id AS id,
  u.firebase_uid AS firebase_uid,
  u.email AS eml,
  u.display_name AS nm,
  u.provider AS prv,
  u.locale AS loc,
  u.last_login AS "in",
  u.created_at AS up,
  u.is_deleted AS x,
  u.deleted_at AS ddt,

  -- Email preferences as nested object
  json_build_object(
    'optOut', ep.opt_out_all,
    'svcUpdates', ep.opt_out_service_updates,
    'features', ep.opt_out_features
  ) AS "emlPref",

  -- AI preferences as nested object
  CASE
    WHEN ap.ai_enabled IS NOT NULL THEN
      json_build_object(
        'aiEnabled', ap.ai_enabled,
        'provider', ap.provider,
        'reasoningLevel', ap.reasoning_level
      )
    ELSE NULL
  END AS "aiPreferences",

  -- Subscription info
  CASE
    WHEN s.id IS NOT NULL THEN
      json_build_object(
        'status', s.status,
        'source', s.source,
        'expiresAt', s.expires_at,
        'stripeCustomerId', s.stripe_customer_id,
        'stripeSubscriptionId', s.stripe_subscription_id
      )
    ELSE NULL
  END AS subscription

FROM users u
LEFT JOIN email_preferences ep ON u.id = ep.user_id
LEFT JOIN ai_preferences ap ON u.id = ap.user_id
LEFT JOIN subscriptions s ON u.id = s.user_id;

-- View for settings with field mappings
CREATE OR REPLACE VIEW v_settings AS
SELECT
  us.user_id AS user_id,
  us.user_id AS id,
  us.last_selected_budget_id AS bgt,
  us.planner_header_type AS "plnHd"
FROM user_settings us;

-- View for budgets with field mappings
CREATE OR REPLACE VIEW v_budgets AS
SELECT
  b.id AS id,
  b.user_id AS usr,
  b.name AS nm,
  b.currency AS cur,
  b.sort_order AS sort,
  b.is_deleted AS x,
  b.deleted_at AS ddt,
  b.is_ai_generated AS ai,
  b.is_integrated_ai AS "int"
FROM budgets b;

-- View for accounts with field mappings
CREATE OR REPLACE VIEW v_accounts AS
SELECT
  a.id AS id,
  a.budget_id AS bgt,
  a.name AS nm,
  a.description AS des,
  a.balance AS bal,
  a.foreground_color AS clr,
  a.background_color AS bg,
  a.icon_name AS icn,
  a.sort_order AS sort
FROM accounts a;

-- View for categories with field mappings
CREATE OR REPLACE VIEW v_categories AS
SELECT
  c.id AS id,
  c.budget_id AS bgt,
  c.type AS typ,
  c.name AS nm,
  c.description AS des,
  c.icon_name AS icn,
  c.foreground_color AS clr,
  c.background_color AS bg,
  c.sort_order AS sort,
  c.parent_id AS par
FROM categories c;

-- View for items with schedules and field mappings
CREATE OR REPLACE VIEW v_items AS
SELECT
  i.id AS id,
  i.budget_id AS bgt,
  i.name AS nm,
  i.description AS des,
  i.account_id AS act,
  i.category_id AS cat,
  i.auto_pay AS auto,
  i.sort_order AS sort,
  i.bank_description AS bnk,
  i.track_actuals AS trk,

  -- Deleted positions array
  (SELECT array_agg(position ORDER BY position)
   FROM item_deleted_positions
   WHERE item_id = i.id) AS del,

  -- Resolved positions array
  (SELECT array_agg(position ORDER BY position)
   FROM item_resolved_positions
   WHERE item_id = i.id) AS res,

  -- Transaction hashes array
  (SELECT json_agg(
    json_build_object(
      'h', th.hash,
      'd', th.processed_date
    ) ORDER BY th.processed_date DESC
  ) FROM transaction_hashes th
   WHERE th.item_id = i.id) AS "txHsh",

  -- Schedules array
  (SELECT json_agg(
    json_build_object(
      'amt', s.amount,
      'rep', s.is_repeating,
      'weekly', s.is_weekly,
      'evy', s.interval_every,
      'on', s.one_time_date,
      'dts', (SELECT array_agg(day_of_month ORDER BY day_of_month)
              FROM schedule_monthly_dates
              WHERE schedule_id = s.id),
      'beg', s.start_date,
      'hasEnd', s.has_end,
      'end', s.end_date,
      'dys', (SELECT array_agg(day_of_week ORDER BY day_of_week)
              FROM schedule_weekdays
              WHERE schedule_id = s.id)
    )
  ) FROM schedules s WHERE s.item_id = i.id) AS sch

FROM items i;

-- View for item event changes with field mappings
CREATE OR REPLACE VIEW v_item_event_changes AS
SELECT
  iec.id AS id,
  iec.budget_id AS "budgetId",
  iec.item_id AS "itemId",
  iec.position AS pos,
  iec.name AS nm,
  iec.description AS des,
  iec.category_id AS cat,
  iec.account_id AS act,
  iec.sort_order AS sort,
  iec.amount AS amt,
  iec.status AS sts,
  iec.pay_on_date AS "payOn",
  iec.paid_date AS "pdOn",

  -- Transactions array
  (SELECT json_agg(
    json_build_object(
      'id', t.id,
      'amount', t.amount,
      'date', t.date,
      'description', t.description
    ) ORDER BY t.date
  ) FROM transactions t
   WHERE t.item_event_change_id = iec.id) AS txs

FROM item_event_changes iec
WHERE iec.is_in_history = false; -- Only show active changes

-- View for history items with field mappings
CREATE OR REPLACE VIEW v_history AS
SELECT
  h.id AS id,
  h.status AS sts,
  h.date AS dt,

  -- Item info
  h.budget_id AS "bgtId",
  h.item_id AS "itmId",
  h.position AS pos,
  h.due_date AS due,

  -- Item/change data
  h.name AS nm,
  h.description AS des,
  h.amount AS amt,
  h.paid_date AS pd,
  h.budgeted_amount AS "bgtAmt",

  -- Account info
  h.account_id AS "actId",
  h.account_name AS "actNm",

  -- Category info
  h.category_id AS "catId",
  h.category_type AS "catTyp",
  h.category_name AS "catNm",

  -- Category styling
  h.foreground_color AS clr,
  h.background_color AS bg,
  h.icon_name AS icn,

  -- Hashes for undo validation
  h.item_hash AS "itmHash",
  h.account_hash AS "actHash",
  h.category_hash AS "catHash",
  h.transaction_hash AS "txHsh",

  -- Full text search terms
  (SELECT array_agg(search_term)
   FROM history_search_terms
   WHERE history_id = h.id) AS "fullTextIndex"

FROM history h;

-- View for budget shares with field mappings
CREATE OR REPLACE VIEW v_budget_shares AS
SELECT
  bs.id,
  bs.budget_id,
  bs.shared_by_user_id,
  bs.shared_with_email,
  bs.shared_with_user_id,
  bs.permission,
  bs.accepted_at,
  bs.expires_at,
  bs.created_at,

  -- Include budget name for display
  b.name AS budget_name,

  -- Include sharer's name
  u.display_name AS shared_by_name,
  u.email AS shared_by_email

FROM budget_shares bs
JOIN budgets b ON bs.budget_id = b.id
JOIN users u ON bs.shared_by_user_id = u.id;

-- Composite view for budget with all related data (for efficient fetching)
CREATE OR REPLACE VIEW v_budget_complete AS
SELECT
  b.id,
  b.usr,
  b.nm,
  b.cur,
  b.sort,
  b.x,
  b.ddt,
  b.ai,
  b."int",

  -- Accounts array
  (SELECT json_agg(
    json_build_object(
      'id', a.id,
      'bgt', a.bgt,
      'nm', a.nm,
      'des', a.des,
      'bal', a.bal,
      'clr', a.clr,
      'bg', a.bg,
      'icn', a.icn,
      'sort', a.sort
    ) ORDER BY a.sort
  ) FROM v_accounts a WHERE a.bgt = b.id) AS accounts,

  -- Categories array
  (SELECT json_agg(
    json_build_object(
      'id', c.id,
      'bgt', c.bgt,
      'typ', c.typ,
      'nm', c.nm,
      'des', c.des,
      'icn', c.icn,
      'clr', c.clr,
      'bg', c.bg,
      'sort', c.sort,
      'par', c.par
    ) ORDER BY c.sort
  ) FROM v_categories c WHERE c.bgt = b.id) AS categories,

  -- Items count
  (SELECT COUNT(*) FROM items WHERE budget_id = b.id) AS items_count

FROM v_budgets b;

-- View for dashboard data aggregation
CREATE OR REPLACE VIEW v_dashboard_summary AS
SELECT
  b.id AS budget_id,
  b.usr AS user_id,

  -- Calculate income total for current month
  (SELECT COALESCE(SUM(s.amount), 0)
   FROM items i
   JOIN schedules s ON s.item_id = i.id
   JOIN categories c ON i.category_id = c.id
   WHERE i.budget_id = b.id
     AND c.type = 'I'
     AND (s.one_time_date BETWEEN DATE_TRUNC('month', CURRENT_DATE)
          AND DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month' - INTERVAL '1 day'
          OR s.is_repeating = true)
  ) AS monthly_income,

  -- Calculate expense total for current month
  (SELECT COALESCE(SUM(s.amount), 0)
   FROM items i
   JOIN schedules s ON s.item_id = i.id
   JOIN categories c ON i.category_id = c.id
   WHERE i.budget_id = b.id
     AND c.type = 'E'
     AND (s.one_time_date BETWEEN DATE_TRUNC('month', CURRENT_DATE)
          AND DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month' - INTERVAL '1 day'
          OR s.is_repeating = true)
  ) AS monthly_expenses,

  -- Calculate total account balance
  (SELECT COALESCE(SUM(balance), 0)
   FROM accounts
   WHERE budget_id = b.id
  ) AS total_balance

FROM v_budgets b
WHERE b.x IS NOT TRUE; -- Only active budgets

-- View for user's accessible budgets (owned or shared)
CREATE OR REPLACE VIEW v_user_accessible_budgets AS
SELECT
  b.id,
  b.usr,
  b.nm,
  b.cur,
  b.sort,
  b.x,
  b.ddt,
  b.ai,
  b."int",
  u.id AS viewer_user_id,
  'owner' AS access_type,
  'admin' AS permission
FROM v_budgets b
JOIN users u ON b.usr = u.id

UNION ALL

SELECT
  b.id,
  b.usr,
  b.nm,
  b.cur,
  b.sort,
  b.x,
  b.ddt,
  b.ai,
  b."int",
  bs.shared_with_user_id AS viewer_user_id,
  'shared' AS access_type,
  bs.permission
FROM v_budgets b
JOIN budget_shares bs ON b.id = bs.budget_id
WHERE bs.accepted_at IS NOT NULL
  AND (bs.expires_at IS NULL OR bs.expires_at > NOW());

-- Index on views for performance
-- Note: These are actually materialized views that need to be refreshed
-- For real-time data, use regular views as above

-- Create function to refresh all materialized views (if needed for performance)
CREATE OR REPLACE FUNCTION fn_refresh_materialized_views()
RETURNS void AS $$
BEGIN
  -- Add REFRESH MATERIALIZED VIEW statements here if converting any views to materialized
  -- Example: REFRESH MATERIALIZED VIEW CONCURRENTLY mv_dashboard_summary;
  RETURN;
END;
$$ LANGUAGE plpgsql;