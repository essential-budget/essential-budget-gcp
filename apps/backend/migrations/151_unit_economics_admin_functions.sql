-- ============================================================================
-- 151: Admin unit-economics and consultant-equity query functions
-- ============================================================================
-- Operator-only (Cloud SQL Studio). Money is integer cents.
-- Depends on migration 150 ledgers.

-- Users whose first paid charge falls inside a consultant contract.
CREATE OR REPLACE FUNCTION fn_consultant_book(p_consultant_id uuid)
RETURNS TABLE (user_id uuid, originated_on date)
LANGUAGE sql
STABLE
AS $$
  SELECT so.user_id, so.originated_on
  FROM subscription_origins so
  INNER JOIN consultants c ON c.id = p_consultant_id
  WHERE so.originated_on >= c.starts_on
    AND so.originated_on <= COALESCE(c.ends_on, DATE '9999-12-31');
$$;

ALTER FUNCTION fn_consultant_book(uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_consultant_book(uuid) TO db_app;

-- Per-user month for currently entitled Premium (live state, current month).
CREATE OR REPLACE FUNCTION admin_premium_unit_economics_detail(
  p_month date DEFAULT (date_trunc('month', CURRENT_DATE))::date
)
RETURNS TABLE (
  user_id uuid,
  email text,
  is_manual_premium boolean,
  revenue_cents bigint,
  paddle_payments bigint,
  paddle_fee_cents bigint,
  ai_cost_cents bigint,
  plaid_accounts bigint,
  plaid_account_cost_cents bigint,
  plaid_balance_calls bigint,
  plaid_balance_cost_cents bigint,
  hosting_allocated_cents bigint,
  total_cost_cents bigint,
  profit_cents bigint
)
-- VOLATILE (default): DROP/CREATE TEMP TABLE is rejected in a STABLE function.
LANGUAGE plpgsql
AS $$
DECLARE
  month_start date := date_trunc('month', p_month)::date;
  month_end date := (date_trunc('month', p_month) + INTERVAL '1 month' - INTERVAL '1 day')::date;
  is_current boolean := date_trunc('month', p_month)::date = date_trunc('month', CURRENT_DATE)::date;
  hosting_cents integer := fn_unit_economics_cents('hosting_cost_cents_month', 20000);
  hosting_base integer := fn_unit_economics_cents('hosting_base_cents', 20000);
  plaid_tx integer := fn_unit_economics_cents('plaid_transactions_cents_per_account_month', 30);
  plaid_rec integer := fn_unit_economics_cents('plaid_recurring_cents_per_account_month', 15);
  plaid_bal integer := fn_unit_economics_cents('plaid_balance_cents_per_call', 10);
  paddle_fee integer := fn_unit_economics_cents('paddle_fee_cents_per_transaction', 99);
  n_users integer;
  leftover bigint;
BEGIN
  DROP TABLE IF EXISTS tmp_ue_users;
  CREATE TEMP TABLE tmp_ue_users ON COMMIT DROP AS
  SELECT DISTINCT u.id AS user_id, u.email, COALESCE(u.manual_premium_override, false) AS is_manual_premium
  FROM users u
  WHERE
    EXISTS (
      SELECT 1 FROM financial_audit_log fal
      WHERE fal.user_id = u.id
        AND fal.event_type IN ('subscription_payment_success', 'subscription_payment_refund')
        AND fal.created_at::date BETWEEN month_start AND month_end
    )
    OR (
      is_current AND (
        COALESCE(u.manual_premium_override, false)
        OR EXISTS (
          SELECT 1 FROM subscriptions s
          WHERE s.user_id = u.id
            AND s.source = 'paddle'
            AND s.tier <> 'free'
            AND (
              s.status = 'active'
              OR (
                s.status = 'canceled'
                AND s.current_period_end IS NOT NULL
                AND s.current_period_end > NOW()
              )
            )
        )
      )
    );

  SELECT COUNT(*)::integer INTO n_users FROM tmp_ue_users;
  leftover := GREATEST(hosting_cents - hosting_base, 0)::bigint;

  RETURN QUERY
  SELECT
    d.user_id,
    d.email,
    d.is_manual_premium,
    d.revenue_cents,
    d.paddle_payments,
    d.paddle_fee_cents,
    d.ai_cost_cents,
    d.plaid_accounts,
    d.plaid_account_cost_cents,
    d.plaid_balance_calls,
    d.plaid_balance_cost_cents,
    d.hosting_allocated_cents,
    (
      d.paddle_fee_cents
      + d.ai_cost_cents
      + d.plaid_account_cost_cents
      + d.plaid_balance_cost_cents
      + d.hosting_allocated_cents
    ),
    d.revenue_cents - (
      d.paddle_fee_cents
      + d.ai_cost_cents
      + d.plaid_account_cost_cents
      + d.plaid_balance_cost_cents
      + d.hosting_allocated_cents
    )
  FROM (
    SELECT
      t.user_id,
      t.email,
      t.is_manual_premium,
      COALESCE(rev.revenue_cents, 0) AS revenue_cents,
      COALESCE(rev.paddle_payments, 0) AS paddle_payments,
      COALESCE(rev.paddle_payments, 0) * paddle_fee AS paddle_fee_cents,
      COALESCE(ai.cost_cents, 0)::bigint AS ai_cost_cents,
      COALESCE(plaid.acct_count, 0) AS plaid_accounts,
      COALESCE(plaid.acct_count, 0) * (plaid_tx + plaid_rec) AS plaid_account_cost_cents,
      COALESCE(bal.call_count, 0)::bigint AS plaid_balance_calls,
      COALESCE(bal.call_count, 0)::bigint * plaid_bal AS plaid_balance_cost_cents,
      CASE
        WHEN n_users IS NULL OR n_users = 0 THEN 0
        ELSE leftover / n_users
          + CASE
            WHEN ROW_NUMBER() OVER (ORDER BY t.user_id)
              <= leftover % n_users
            THEN 1 ELSE 0
          END
      END AS hosting_allocated_cents
    FROM tmp_ue_users t
    LEFT JOIN LATERAL (
      SELECT
        COALESCE(SUM(ROUND(fal.amount * 100)) FILTER (
          WHERE fal.event_type IN ('subscription_payment_success', 'subscription_payment_refund')
        ), 0)::bigint AS revenue_cents,
        COUNT(*) FILTER (
          WHERE fal.event_type = 'subscription_payment_success'
        )::bigint AS paddle_payments
      FROM financial_audit_log fal
      WHERE fal.user_id = t.user_id
        AND fal.created_at::date BETWEEN month_start AND month_end
    ) rev ON true
    LEFT JOIN LATERAL (
      SELECT GREATEST(
        COALESCE((
          SELECT m.cost_cents FROM ai_cost_monthly m
          WHERE m.user_id = t.user_id AND m.month = month_start
        ), 0),
        CASE WHEN is_current THEN COALESCE((
          SELECT SUM(au.total_cost_cents) FROM ai_usage au
          WHERE au.user_id = t.user_id
            AND au.created_at >= month_start
            AND au.created_at < month_start + INTERVAL '1 month'
        ), 0) ELSE 0 END
      ) AS cost_cents
    ) ai ON true
    LEFT JOIN LATERAL (
      SELECT GREATEST(
        COALESCE((
          SELECT COUNT(*) FROM plaid_account_month pam
          WHERE pam.user_id = t.user_id AND pam.month = month_start
        ), 0),
        CASE WHEN is_current THEN COALESCE((
          SELECT COUNT(*) FROM plaid_accounts pa
          INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
          WHERE pi.user_id = t.user_id
        ), 0) ELSE 0 END
      )::bigint AS acct_count
    ) plaid ON true
    LEFT JOIN LATERAL (
      SELECT COALESCE(b.call_count, 0) AS call_count
      FROM plaid_balance_call_month b
      WHERE b.user_id = t.user_id AND b.month = month_start
    ) bal ON true
  ) d
  ORDER BY d.email;
END;
$$;

ALTER FUNCTION admin_premium_unit_economics_detail(date) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_premium_unit_economics_detail(date) TO db_app;

CREATE OR REPLACE FUNCTION admin_premium_unit_economics_summary(
  p_month date DEFAULT (date_trunc('month', CURRENT_DATE))::date
)
RETURNS TABLE (
  month date,
  premium_users bigint,
  revenue_cents bigint,
  ai_cost_cents bigint,
  plaid_cost_cents bigint,
  paddle_fee_cents bigint,
  hosting_allocated_cents bigint,
  total_cost_cents bigint,
  profit_cents bigint,
  avg_profit_cents_per_user bigint
)
LANGUAGE sql
AS $$
  SELECT
    date_trunc('month', p_month)::date;
    COUNT(*)::bigint,
    COALESCE(SUM(d.revenue_cents), 0),
    COALESCE(SUM(d.ai_cost_cents), 0),
    COALESCE(SUM(d.plaid_account_cost_cents + d.plaid_balance_cost_cents), 0),
    COALESCE(SUM(d.paddle_fee_cents), 0),
    COALESCE(SUM(d.hosting_allocated_cents), 0),
    COALESCE(SUM(d.total_cost_cents), 0),
    COALESCE(SUM(d.profit_cents), 0),
    CASE WHEN COUNT(*) = 0 THEN 0
      ELSE ROUND(AVG(d.profit_cents))::bigint
    END
  FROM admin_premium_unit_economics_detail(p_month) d;
$$;

ALTER FUNCTION admin_premium_unit_economics_summary(date) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_premium_unit_economics_summary(date) TO db_app;

-- Consultant aggregate for a query range. Book = origins inside the contract
-- window. Money and costs are those of the book inside [p_from, p_to].
CREATE OR REPLACE FUNCTION admin_consultant_equity(
  p_consultant_id uuid,
  p_from date,
  p_to date
)
RETURNS TABLE (
  consultant_id uuid,
  consultant_name text,
  consultant_type text,
  contract_starts_on date,
  contract_ends_on date,
  equity_percent numeric,
  range_from date,
  range_to date,
  book_subscriptions bigint,
  revenue_cents bigint,
  ai_cost_cents bigint,
  plaid_cost_cents bigint,
  paddle_fee_cents bigint,
  hosting_cost_cents bigint,
  total_cost_cents bigint,
  profit_cents bigint,
  equity_owed_cents bigint
)
LANGUAGE plpgsql
AS $$
DECLARE
  c consultants%ROWTYPE;
  paddle_fee integer := fn_unit_economics_cents('paddle_fee_cents_per_transaction', 99);
  plaid_tx integer := fn_unit_economics_cents('plaid_transactions_cents_per_account_month', 30);
  plaid_rec integer := fn_unit_economics_cents('plaid_recurring_cents_per_account_month', 15);
  plaid_bal integer := fn_unit_economics_cents('plaid_balance_cents_per_call', 10);
  v_revenue bigint := 0;
  v_payments bigint := 0;
  v_ai bigint := 0;
  v_plaid_acct bigint := 0;
  v_plaid_calls bigint := 0;
  v_hosting bigint := 0;
  v_book bigint := 0;
  v_costs bigint := 0;
  v_profit bigint := 0;
  month_cursor date;
  v_hosting_month bigint;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from > p_to THEN
    RAISE EXCEPTION 'p_from and p_to are required and p_from must be on or before p_to';
  END IF;
  -- Inclusive span must stay inside CONSULTANT_EQUITY_RANGE_MAX_DAYS (731).
  IF (p_to - p_from) > 730 THEN
    RAISE EXCEPTION 'INVALID_CONSULTANT: Report range must be 731 calendar dates or fewer';
  END IF;

  SELECT * INTO c FROM consultants WHERE id = p_consultant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Consultant not found: %', p_consultant_id;
  END IF;

  SELECT COUNT(*)::bigint INTO v_book FROM fn_consultant_book(p_consultant_id);

  SELECT
    COALESCE(SUM(ROUND(fal.amount * 100)) FILTER (
      WHERE fal.event_type IN (
        'subscription_payment_success',
        'subscription_payment_refund'
      )
    ), 0)::bigint,
    COUNT(*) FILTER (WHERE fal.event_type = 'subscription_payment_success')::bigint
  INTO v_revenue, v_payments
  FROM financial_audit_log fal
  WHERE fal.user_id IN (SELECT b.user_id FROM fn_consultant_book(p_consultant_id) b)
    AND fal.created_at::date BETWEEN p_from AND p_to;

  SELECT COALESCE(SUM(inner_ai.cost_cents), 0)::bigint INTO v_ai
  FROM (
    SELECT GREATEST(
      COALESCE((
        SELECT cm.cost_cents FROM ai_cost_monthly cm
        WHERE cm.user_id = b.user_id AND cm.month = gs.month
      ), 0),
      CASE WHEN gs.month = date_trunc('month', CURRENT_DATE)::date
        THEN COALESCE((
          SELECT SUM(au.total_cost_cents) FROM ai_usage au
          WHERE au.user_id = b.user_id
            AND au.created_at >= gs.month
            AND au.created_at < gs.month + INTERVAL '1 month'
        ), 0)
        ELSE 0
      END
    ) AS cost_cents
    FROM fn_consultant_book(p_consultant_id) b
    CROSS JOIN generate_series(
      date_trunc('month', p_from)::date,
      date_trunc('month', p_to)::date,
      INTERVAL '1 month'
    ) AS gs(month)
    WHERE gs.month >= date_trunc('month', b.originated_on)::date
  ) inner_ai;

  SELECT COALESCE(SUM(inner_p.acct), 0)::bigint INTO v_plaid_acct
  FROM (
    SELECT GREATEST(
      COALESCE((
        SELECT COUNT(*) FROM plaid_account_month pam
        WHERE pam.user_id = b.user_id AND pam.month = gs.month
      ), 0),
      CASE WHEN gs.month = date_trunc('month', CURRENT_DATE)::date
        THEN COALESCE((
          SELECT COUNT(*) FROM plaid_accounts pa
          INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
          WHERE pi.user_id = b.user_id
        ), 0)
        ELSE 0
      END
    ) AS acct
    FROM fn_consultant_book(p_consultant_id) b
    CROSS JOIN generate_series(
      date_trunc('month', p_from)::date,
      date_trunc('month', p_to)::date,
      INTERVAL '1 month'
    ) AS gs(month)
    WHERE gs.month >= date_trunc('month', b.originated_on)::date
  ) inner_p;

  SELECT COALESCE(SUM(bcm.call_count), 0)::bigint INTO v_plaid_calls
  FROM plaid_balance_call_month bcm
  INNER JOIN fn_consultant_book(p_consultant_id) b ON b.user_id = bcm.user_id
  WHERE bcm.month BETWEEN date_trunc('month', p_from)::date
      AND date_trunc('month', p_to)::date
    AND bcm.month >= date_trunc('month', b.originated_on)::date;

  v_hosting := 0;
  month_cursor := date_trunc('month', p_from)::date;
  WHILE month_cursor <= date_trunc('month', p_to)::date LOOP
    SELECT COALESCE(SUM(d.hosting_allocated_cents), 0)::bigint
    INTO v_hosting_month
    FROM admin_premium_unit_economics_detail(month_cursor) d
    WHERE d.user_id IN (
      SELECT b.user_id FROM fn_consultant_book(p_consultant_id) b
    );
    v_hosting := v_hosting + COALESCE(v_hosting_month, 0);
    month_cursor := (month_cursor + INTERVAL '1 month')::date;
  END LOOP;

  v_costs :=
    (COALESCE(v_payments, 0) * paddle_fee)
    + COALESCE(v_ai, 0)
    + (COALESCE(v_plaid_acct, 0) * (plaid_tx + plaid_rec))
    + (COALESCE(v_plaid_calls, 0) * plaid_bal)
    + COALESCE(v_hosting, 0);
  v_profit := COALESCE(v_revenue, 0) - v_costs;

  consultant_id := c.id;
  consultant_name := c.name;
  consultant_type := c.consultant_type;
  contract_starts_on := c.starts_on;
  contract_ends_on := c.ends_on;
  equity_percent := c.equity_percent;
  range_from := p_from;
  range_to := p_to;
  book_subscriptions := COALESCE(v_book, 0);
  revenue_cents := COALESCE(v_revenue, 0);
  ai_cost_cents := COALESCE(v_ai, 0);
  plaid_cost_cents := (COALESCE(v_plaid_acct, 0) * (plaid_tx + plaid_rec))
    + (COALESCE(v_plaid_calls, 0) * plaid_bal);
  paddle_fee_cents := COALESCE(v_payments, 0) * paddle_fee;
  hosting_cost_cents := COALESCE(v_hosting, 0);
  total_cost_cents := v_costs;
  profit_cents := v_profit;
  equity_owed_cents := ROUND(
    GREATEST(v_profit, 0)::numeric * c.equity_percent / 100.0
  )::bigint;
  RETURN NEXT;
END;
$$;

ALTER FUNCTION admin_consultant_equity(uuid, date, date) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_consultant_equity(uuid, date, date) TO db_app;

CREATE OR REPLACE FUNCTION admin_consultant_book(p_consultant_id uuid)
RETURNS TABLE (
  user_id uuid,
  email text,
  originated_on date
)
LANGUAGE sql
STABLE
AS $$
  SELECT b.user_id, u.email, b.originated_on
  FROM fn_consultant_book(p_consultant_id) b
  LEFT JOIN users u ON u.id = b.user_id
  ORDER BY b.originated_on, u.email;
$$;

ALTER FUNCTION admin_consultant_book(uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_consultant_book(uuid) TO db_app;

CREATE OR REPLACE FUNCTION fn_list_consultants()
RETURNS SETOF consultants
LANGUAGE sql
STABLE
AS $$
  SELECT * FROM consultants
  ORDER BY consultant_type, starts_on, name;
$$;

ALTER FUNCTION fn_list_consultants() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_list_consultants() TO db_app;
