-- ============================================================================
-- 150: Unit economics ledgers, consultant equity, cost snapshots
-- ============================================================================
-- Accurate Premium P&L needs four facts that the product did not persist:
--
--   1. AI cost after the 30-day ai_usage purge (monthly cents per user).
--   2. Which Plaid accounts existed in which month (Plaid bills per account
--      even after we delete the row).
--   3. How many /accounts/balance/get calls each user made (Plaid bills
--      $0.10 per call).
--   4. Each completed Premium payment (and refund), not only the latest
--      subscriptions.transaction_id.
--
-- Consultants earn a percentage of *profit* on Premium subscriptions whose
-- first paid charge (origin) falls inside their contract window. consultant_type
-- is the role (social_media, and later values added to the CHECK). That book
-- then trails: a later query range still includes those originations.
--
-- Request-level ai_usage still deletes after 30 days (privacy). The monthly
-- cost rollup has no prompts, tokens, or endpoints.
--
-- Money in the admin functions is integer cents. financial_audit_log.amount
-- stays dollars (the table's existing convention); the functions convert.

-- ---------------------------------------------------------------------------
-- Settings (operator-editable). INSERT does not overwrite a live value.
-- ---------------------------------------------------------------------------
INSERT INTO app_settings (key, value, updated_at)
VALUES
  ('hosting_cost_cents_month', '20000', NOW()),
  ('hosting_base_cents', '20000', NOW()),
  ('plaid_transactions_cents_per_account_month', '30', NOW()),
  ('plaid_recurring_cents_per_account_month', '15', NOW()),
  ('plaid_balance_cents_per_call', '10', NOW()),
  ('paddle_fee_cents_per_transaction', '99', NOW())
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Monthly AI cost (survives the ai_usage 30-day delete)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_cost_monthly (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month date NOT NULL,
  cost_cents numeric(14, 5) NOT NULL,
  request_count bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, month),
  CONSTRAINT ai_cost_monthly_month_chk CHECK (month = date_trunc('month', month)::date)
);

ALTER TABLE ai_cost_monthly OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_cost_monthly TO db_app;

COMMENT ON TABLE ai_cost_monthly IS
  'Per-user calendar-month sum of ai_usage.total_cost_cents. Written before the 30-day ai_usage purge so unit economics survive request-level deletion.';

-- ---------------------------------------------------------------------------
-- Plaid account occupancy (billable even after disconnect)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plaid_account_month (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plaid_account_id uuid NOT NULL,
  month date NOT NULL,
  PRIMARY KEY (user_id, plaid_account_id, month),
  CONSTRAINT plaid_account_month_month_chk CHECK (month = date_trunc('month', month)::date)
);

ALTER TABLE plaid_account_month OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_account_month TO db_app;

CREATE INDEX IF NOT EXISTS idx_plaid_account_month_month
  ON plaid_account_month (month);

COMMENT ON TABLE plaid_account_month IS
  'Plaid bills Transactions + Recurring per connected account per month. A row means that account was connected at some point in the month, including after a later disconnect.';

-- ---------------------------------------------------------------------------
-- Plaid Balance API calls ($0.10 per call)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS plaid_balance_call_month (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  month date NOT NULL,
  call_count integer NOT NULL,
  PRIMARY KEY (user_id, month),
  CONSTRAINT plaid_balance_call_month_month_chk CHECK (month = date_trunc('month', month)::date),
  CONSTRAINT plaid_balance_call_month_count_chk CHECK (call_count >= 0)
);

ALTER TABLE plaid_balance_call_month OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_balance_call_month TO db_app;

-- ---------------------------------------------------------------------------
-- First paid Premium charge (consultant attribution / "created")
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS subscription_origins (
  user_id uuid PRIMARY KEY,
  originated_on date NOT NULL,
  paddle_subscription_id text,
  created_at timestamptz NOT NULL DEFAULT NOW()
);

ALTER TABLE subscription_origins OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON subscription_origins TO db_app;

COMMENT ON TABLE subscription_origins IS
  'First successful paid Premium charge per user. Consultant equity uses originated_on as the subscription created date. ON CONFLICT DO NOTHING keeps the first charge. No FK to users: the row must survive account deletion the same way financial_audit_log does, or a past payout cannot be reproduced. Existing Premium users are backfilled from the earliest known paid charge, else subscription/user created_at, so they cannot enter a later consultant book.';

CREATE INDEX IF NOT EXISTS idx_subscription_origins_on
  ON subscription_origins (originated_on);

-- ---------------------------------------------------------------------------
-- Consultants (typed contracts: social_media, and later roles)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS consultants (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  name text NOT NULL,
  consultant_type text NOT NULL,
  starts_on date NOT NULL,
  ends_on date,
  equity_percent numeric(7, 4) NOT NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT consultants_name_chk CHECK (length(btrim(name)) > 0),
  CONSTRAINT consultants_type_chk CHECK (consultant_type IN ('social_media')),
  CONSTRAINT consultants_dates_chk CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT consultants_equity_chk CHECK (
    equity_percent > 0 AND equity_percent <= 100
  )
);

ALTER TABLE consultants OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON consultants TO db_app;

COMMENT ON TABLE consultants IS
  'Consultant contracts. consultant_type is the role (social_media today; add values to consultants_type_chk and CONSULTANT_TYPES together). equity_percent is percent of profit (5.0000 = 5%) on Premium subscriptions whose first paid charge falls on [starts_on, ends_on].';

COMMENT ON COLUMN consultants.consultant_type IS
  'Role for this contract. Keep the CHECK in sync with CONSULTANT_TYPES in packages/admin-shared.';

-- ---------------------------------------------------------------------------
-- Payment idempotency + refund event type
-- ---------------------------------------------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS idx_financial_audit_sub_payment_txn
  ON financial_audit_log (paddle_transaction_id)
  WHERE event_type = 'subscription_payment_success'
    AND paddle_transaction_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_financial_audit_sub_refund_txn
  ON financial_audit_log (paddle_transaction_id)
  WHERE event_type = 'subscription_payment_refund'
    AND paddle_transaction_id IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'financial_audit_log_event_type_check'
  ) THEN
    ALTER TABLE financial_audit_log
      DROP CONSTRAINT financial_audit_log_event_type_check;
  END IF;

  ALTER TABLE financial_audit_log
    ADD CONSTRAINT financial_audit_log_event_type_check
    CHECK (event_type IN (
      'subscription_created',
      'subscription_updated',
      'subscription_canceled',
      'subscription_payment_success',
      'subscription_payment_failed',
      'subscription_payment_refund',
      'credits_purchased',
      'credits_expired',
      'credits_revoked_refund',
      'credits_revoked_account_deleted',
      'credits_revoked_subscription_canceled',
      'credits_granted_premium_signup',
      'credits_refunded_technical_failure',
      'credits_granted_promotion',
      'ai_credits_purchased',
      'ai_credits_revoked_refund'
    ));
END $$;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_unit_economics_cents(p_key text, p_default integer)
RETURNS integer
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(btrim((SELECT s.value FROM app_settings s WHERE s.key = p_key)), '')::integer,
    p_default
  );
$$;

ALTER FUNCTION fn_unit_economics_cents(text, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_unit_economics_cents(text, integer) TO db_app;

CREATE OR REPLACE FUNCTION fn_record_plaid_account_months(
  p_user_id uuid,
  p_account_ids uuid[]
) RETURNS void
LANGUAGE sql
AS $$
  INSERT INTO plaid_account_month (user_id, plaid_account_id, month)
  SELECT p_user_id, account_id, date_trunc('month', CURRENT_DATE)::date
  FROM unnest(p_account_ids) AS account_id
  WHERE account_id IS NOT NULL
  ON CONFLICT DO NOTHING;
$$;

ALTER FUNCTION fn_record_plaid_account_months(uuid, uuid[]) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_record_plaid_account_months(uuid, uuid[]) TO db_app;

CREATE OR REPLACE FUNCTION fn_snapshot_plaid_account_months()
RETURNS integer
LANGUAGE sql
AS $$
  WITH ins AS (
    INSERT INTO plaid_account_month (user_id, plaid_account_id, month)
    SELECT pi.user_id, pa.id, date_trunc('month', CURRENT_DATE)::date
    FROM plaid_accounts pa
    INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
    ON CONFLICT DO NOTHING
    RETURNING 1
  )
  SELECT COUNT(*)::integer FROM ins;
$$;

ALTER FUNCTION fn_snapshot_plaid_account_months() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_snapshot_plaid_account_months() TO db_app;

CREATE OR REPLACE FUNCTION fn_increment_plaid_balance_calls(
  p_user_id uuid,
  p_calls integer DEFAULT 1
) RETURNS void
LANGUAGE sql
AS $$
  INSERT INTO plaid_balance_call_month (user_id, month, call_count)
  VALUES (p_user_id, date_trunc('month', CURRENT_DATE)::date, GREATEST(p_calls, 0))
  ON CONFLICT (user_id, month) DO UPDATE
    SET call_count = plaid_balance_call_month.call_count + EXCLUDED.call_count;
$$;

ALTER FUNCTION fn_increment_plaid_balance_calls(uuid, integer) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_increment_plaid_balance_calls(uuid, integer) TO db_app;

CREATE OR REPLACE FUNCTION fn_record_subscription_origin(
  p_user_id uuid,
  p_originated_on date,
  p_paddle_subscription_id text
) RETURNS void
LANGUAGE sql
AS $$
  INSERT INTO subscription_origins (user_id, originated_on, paddle_subscription_id)
  VALUES (p_user_id, p_originated_on, p_paddle_subscription_id)
  ON CONFLICT (user_id) DO NOTHING;
$$;

ALTER FUNCTION fn_record_subscription_origin(uuid, date, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_record_subscription_origin(uuid, date, text) TO db_app;

CREATE OR REPLACE FUNCTION fn_snapshot_ai_costs()
RETURNS integer
LANGUAGE sql
AS $$
  WITH ins AS (
    INSERT INTO ai_cost_monthly (user_id, month, cost_cents, request_count, updated_at)
    SELECT
      au.user_id,
      date_trunc('month', au.created_at)::date,
      SUM(au.total_cost_cents),
      COUNT(*),
      NOW()
    FROM ai_usage au
    GROUP BY au.user_id, date_trunc('month', au.created_at)::date
    ON CONFLICT (user_id, month) DO UPDATE SET
      -- Never shrink a completed month after the 30-day ai_usage purge
      -- leaves only the tail of that month in the request log.
      cost_cents = GREATEST(ai_cost_monthly.cost_cents, EXCLUDED.cost_cents),
      request_count = GREATEST(ai_cost_monthly.request_count, EXCLUDED.request_count),
      updated_at = NOW()
    RETURNING 1
  )
  SELECT COUNT(*)::integer FROM ins;
$$;

ALTER FUNCTION fn_snapshot_ai_costs() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_snapshot_ai_costs() TO db_app;

CREATE OR REPLACE FUNCTION fn_snapshot_unit_economics()
RETURNS TABLE (ai_months_upserted integer, plaid_accounts_upserted integer)
LANGUAGE plpgsql
AS $$
BEGIN
  ai_months_upserted := fn_snapshot_ai_costs();
  plaid_accounts_upserted := fn_snapshot_plaid_account_months();
  RETURN NEXT;
END;
$$;

ALTER FUNCTION fn_snapshot_unit_economics() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_snapshot_unit_economics() TO db_app;

-- ---------------------------------------------------------------------------
-- Consultant CRUD (Cloud SQL Studio)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fn_add_consultant(
  p_name text,
  p_consultant_type text,
  p_starts_on date,
  p_ends_on date,
  p_equity_percent numeric,
  p_notes text DEFAULT NULL
) RETURNS consultants
LANGUAGE plpgsql
AS $$
DECLARE
  result consultants;
BEGIN
  IF p_name IS NULL OR btrim(p_name) = '' THEN
    RAISE EXCEPTION 'Consultant name is required';
  END IF;
  IF p_consultant_type IS NULL OR p_consultant_type NOT IN ('social_media') THEN
    RAISE EXCEPTION 'consultant_type is required';
  END IF;
  IF p_starts_on IS NULL THEN
    RAISE EXCEPTION 'starts_on is required';
  END IF;
  IF p_equity_percent IS NULL OR p_equity_percent <= 0 OR p_equity_percent > 100 THEN
    RAISE EXCEPTION 'equity_percent must be greater than 0 and at most 100';
  END IF;
  IF p_ends_on IS NOT NULL AND p_ends_on < p_starts_on THEN
    RAISE EXCEPTION 'ends_on must be on or after starts_on';
  END IF;

  INSERT INTO consultants (
    name, consultant_type, starts_on, ends_on, equity_percent, notes
  ) VALUES (
    btrim(p_name), p_consultant_type, p_starts_on, p_ends_on, p_equity_percent, p_notes
  )
  RETURNING * INTO result;

  RETURN result;
END;
$$;

ALTER FUNCTION fn_add_consultant(text, text, date, date, numeric, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_add_consultant(text, text, date, date, numeric, text) TO db_app;

-- ---------------------------------------------------------------------------
-- Seed occupancy and AI costs from rows that still exist
-- ---------------------------------------------------------------------------
INSERT INTO plaid_account_month (user_id, plaid_account_id, month)
SELECT pi.user_id, pa.id, date_trunc('month', CURRENT_DATE)::date
FROM plaid_accounts pa
INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
ON CONFLICT DO NOTHING;

INSERT INTO ai_cost_monthly (user_id, month, cost_cents, request_count, updated_at)
SELECT
  au.user_id,
  date_trunc('month', au.created_at)::date,
  SUM(au.total_cost_cents),
  COUNT(*),
  NOW()
FROM ai_usage au
GROUP BY au.user_id, date_trunc('month', au.created_at)::date
ON CONFLICT (user_id, month) DO UPDATE SET
  cost_cents = GREATEST(ai_cost_monthly.cost_cents, EXCLUDED.cost_cents),
  request_count = GREATEST(ai_cost_monthly.request_count, EXCLUDED.request_count),
  updated_at = NOW();

-- Existing Premium users have no live-path origin yet. Without this, the
-- first renewal after deploy becomes originated_on and they enter any
-- contract whose window covers that renewal. Prefer the earliest paid
-- audit row; otherwise the subscription or user created_at, which is
-- before any contract this table can hold.
INSERT INTO subscription_origins (user_id, originated_on, paddle_subscription_id)
SELECT
  u.id,
  COALESCE(
    paid.first_paid_on,
    sub.first_sub_on,
    u.created_at::date
  ),
  sub.paddle_subscription_id
FROM users u
LEFT JOIN LATERAL (
  SELECT MIN(fal.created_at)::date AS first_paid_on
  FROM financial_audit_log fal
  WHERE fal.user_id = u.id
    AND fal.event_type = 'subscription_payment_success'
) paid ON TRUE
LEFT JOIN LATERAL (
  SELECT s.created_at::date AS first_sub_on, s.subscription_id AS paddle_subscription_id
  FROM subscriptions s
  WHERE s.user_id = u.id
    AND s.source = 'paddle'
    AND s.tier <> 'free'
  ORDER BY s.created_at ASC
  LIMIT 1
) sub ON TRUE
WHERE
  paid.first_paid_on IS NOT NULL
  OR sub.first_sub_on IS NOT NULL
  OR COALESCE(u.manual_premium_override, false)
ON CONFLICT (user_id) DO NOTHING;
