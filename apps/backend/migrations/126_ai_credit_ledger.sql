-- Migration 126: Purchased AI credits - persistent rollover balance (v2 pricing D8).
--
-- A single $6.99 Paddle purchase ("500 AI Credits") grants 500 AI credits
-- (1 credit = 1 cent of internal AI accounting, D7) as a PERSISTENT balance:
-- the monthly allowance (MONTHLY_AI_BUDGET_CENTS) spends first, the purchased
-- balance is drawn only when the monthly allowance is exhausted, and the
-- balance never expires. Multiple pack purchases accumulate.
--
-- Model: an append-only per-user ledger.
--   'purchase' rows are positive whole-cent grants (one per Paddle
--              transaction; the partial unique index makes webhook
--              double-delivery idempotent).
--   'draw'     rows are negative and record spend against the purchased
--              balance. Draws are written by fn_draw_ai_purchased_credits
--              right after premium AI usage is recorded, so:
--                balance            = SUM(delta_cents)            (all time)
--                drawn this window  = -SUM(draw rows in window)
--                monthly-attributed = premium ai_usage spend - drawn
--              A draw belongs to the allowance window it was written in;
--              the monthly allowance check subtracts the window's draws, so
--              spend covered by purchased credits never re-consumes the
--              monthly allowance.
--   'revoke'   rows are negative and claw back a refunded purchase
--              (adjustment.created webhook, icon-credits refund pattern),
--              clamped at the remaining balance so it never goes negative.
--
-- The ledger is deliberately INSERT-only for the runtime role: db_app gets no
-- UPDATE/DELETE, so recorded financial history cannot be rewritten at runtime.

CREATE TABLE IF NOT EXISTS public.ai_credit_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  entry_type text NOT NULL CHECK (entry_type IN ('purchase', 'draw', 'revoke')),
  -- Positive for purchases, negative for draws/revokes. NUMERIC because AI
  -- costs carry fractions of a cent (per-million-token pricing), so draws do
  -- too; purchases are whole cents (500 per pack).
  delta_cents numeric(14, 6) NOT NULL,
  CONSTRAINT ai_credit_ledger_delta_sign CHECK (
    (entry_type = 'purchase' AND delta_cents > 0)
    OR (entry_type <> 'purchase' AND delta_cents < 0)
  ),
  -- Audit snapshot for purchases/revokes (matches credit_packs conventions).
  user_email text,
  paddle_transaction_id text,
  price_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.ai_credit_ledger OWNER TO db_owner;
-- INSERT + SELECT only: the ledger is append-only at runtime (see header).
GRANT SELECT, INSERT ON public.ai_credit_ledger TO db_app;

COMMENT ON TABLE public.ai_credit_ledger IS
  'Append-only per-user ledger for purchased AI credits (v2 pricing D8). Balance = SUM(delta_cents); purchases positive, draws/revokes negative. 1 credit = 1 cent (D7).';

-- Webhook/reconciliation idempotency: at most ONE grant per Paddle
-- transaction, and at most one refund revoke per transaction.
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_credit_ledger_purchase_txn
  ON public.ai_credit_ledger (paddle_transaction_id)
  WHERE entry_type = 'purchase';
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_credit_ledger_revoke_txn
  ON public.ai_credit_ledger (paddle_transaction_id)
  WHERE entry_type = 'revoke';

-- Balance and window sums are always per user, draws additionally by time.
CREATE INDEX IF NOT EXISTS idx_ai_credit_ledger_user_created
  ON public.ai_credit_ledger (user_id, created_at);

-- ---------------------------------------------------------------------------
-- fn_check_monthly_ai_budget: purchased-balance-aware allowance check.
--
-- Return-shape change (two appended columns), so the old signature's row type
-- must be dropped explicitly before recreating.
--
-- New semantics (D8 draw order):
--   used_cents      = window premium spend MINUS this window's draws = the
--                     spend attributed to the MONTHLY allowance only.
--   allowed         = monthly allowance not exhausted OR purchased balance
--                     remains. (As before, cost is known only after a call,
--                     so this admits at most one final over-budget request.)
--   remaining_cents = monthly headroom + purchased balance = TOTAL spendable
--                     cents right now (gates compare estimates against this).
--   purchased_balance_cents      = current purchased balance (floored at 0).
--   purchased_drawn_window_cents = draws recorded this window (meter segment).
--
-- Users with no ledger rows get balance 0 / drawn 0, which reduces every
-- expression to the pre-126 behavior exactly.
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.fn_check_monthly_ai_budget(uuid, numeric, timestamptz);

CREATE OR REPLACE FUNCTION public.fn_check_monthly_ai_budget(
  p_user_id uuid,
  p_limit_cents numeric,
  p_window_start timestamptz
)
RETURNS TABLE(
  allowed boolean,
  used_cents numeric,
  limit_cents numeric,
  remaining_cents numeric,
  text_cost_cents numeric,
  image_cost_cents numeric,
  request_count bigint,
  image_count bigint,
  purchased_balance_cents numeric,
  purchased_drawn_window_cents numeric
)
    LANGUAGE plpgsql STABLE
AS $$
DECLARE
  v_spend numeric;
  v_text numeric;
  v_image numeric;
  v_requests bigint;
  v_images bigint;
  v_balance numeric;
  v_drawn numeric;
  v_monthly_used numeric;
BEGIN
  SELECT
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 1), 0),
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 1 AND au.billing_source = 1), 0),
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 2 AND au.billing_source = 1), 0),
    COUNT(*) FILTER (WHERE au.billing_source = 1),
    COALESCE(SUM(au.image_count) FILTER (WHERE au.billing_source = 1), 0)
  INTO v_spend, v_text, v_image, v_requests, v_images
  FROM ai_usage au
  WHERE au.user_id = p_user_id
    AND au.created_at >= p_window_start;

  SELECT
    COALESCE(SUM(l.delta_cents), 0),
    COALESCE(-SUM(l.delta_cents) FILTER (
      WHERE l.entry_type = 'draw' AND l.created_at >= p_window_start), 0)
  INTO v_balance, v_drawn
  FROM ai_credit_ledger l
  WHERE l.user_id = p_user_id;

  v_balance := GREATEST(v_balance, 0);
  v_monthly_used := GREATEST(v_spend - v_drawn, 0);

  RETURN QUERY SELECT
    (v_monthly_used <= p_limit_cents OR v_balance > 0) AS allowed,
    v_monthly_used AS used_cents,
    p_limit_cents AS limit_cents,
    GREATEST(p_limit_cents - v_monthly_used, 0) + v_balance AS remaining_cents,
    v_text AS text_cost_cents,
    v_image AS image_cost_cents,
    v_requests AS request_count,
    v_images AS image_count,
    v_balance AS purchased_balance_cents,
    v_drawn AS purchased_drawn_window_cents;
END;
$$;

ALTER FUNCTION public.fn_check_monthly_ai_budget(uuid, numeric, timestamptz) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_check_monthly_ai_budget(uuid, numeric, timestamptz) TO db_app;

-- ---------------------------------------------------------------------------
-- fn_draw_ai_purchased_credits: record spend against the purchased balance.
--
-- Called right after a premium AI usage row is recorded. Computes how much of
-- the window's premium spend overflows the monthly allowance beyond what is
-- already drawn, and writes ONE catch-up draw for it, capped at the remaining
-- balance (the balance never goes below 0 from draws). Self-healing: a missed
-- draw (e.g. a transient DB error after the usage insert) is folded into the
-- next call's overflow within the same window.
--
-- The advisory lock serializes concurrent AI completions for one user so two
-- simultaneous draws cannot both claim the same overflow (TOCTOU). Same idiom
-- as fn_grant_promotional_credits (migration 124).
--
-- Returns the cents drawn by THIS call (0 when the allowance covers the spend,
-- the balance is empty, or draws are already caught up).
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_draw_ai_purchased_credits(
  p_user_id uuid,
  p_limit_cents numeric,
  p_window_start timestamptz
)
RETURNS numeric
    LANGUAGE plpgsql
AS $$
DECLARE
  v_spend numeric;
  v_balance numeric;
  v_drawn numeric;
  v_overflow numeric;
  v_delta numeric;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('ai_credit_draw_' || p_user_id::text));

  SELECT COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 1), 0)
  INTO v_spend
  FROM ai_usage au
  WHERE au.user_id = p_user_id
    AND au.created_at >= p_window_start;

  SELECT
    COALESCE(SUM(l.delta_cents), 0),
    COALESCE(-SUM(l.delta_cents) FILTER (
      WHERE l.entry_type = 'draw' AND l.created_at >= p_window_start), 0)
  INTO v_balance, v_drawn
  FROM ai_credit_ledger l
  WHERE l.user_id = p_user_id;

  v_overflow := GREATEST(v_spend - p_limit_cents, 0);
  v_delta := LEAST(v_overflow - v_drawn, GREATEST(v_balance, 0));

  IF v_delta > 0 THEN
    INSERT INTO ai_credit_ledger (user_id, entry_type, delta_cents)
    VALUES (p_user_id, 'draw', -v_delta);
    RETURN v_delta;
  END IF;

  RETURN 0;
END;
$$;

ALTER FUNCTION public.fn_draw_ai_purchased_credits(uuid, numeric, timestamptz) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_draw_ai_purchased_credits(uuid, numeric, timestamptz) TO db_app;

-- ---------------------------------------------------------------------------
-- financial_audit_log: allow the AI-credit purchase/refund event types.
-- Same drop-and-recreate idiom as migrations 061/065 (which exist because a
-- TypeScript-only event type rolls back its whole transaction on a 23514
-- check_violation at the database boundary). The list mirrors migration 065
-- plus the two new values emitted by ai-credits.service.ts.
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'financial_audit_log_event_type_check'
  ) THEN
    ALTER TABLE financial_audit_log DROP CONSTRAINT financial_audit_log_event_type_check;
  END IF;

  ALTER TABLE financial_audit_log ADD CONSTRAINT financial_audit_log_event_type_check
    CHECK (event_type IN (
      -- Subscription events
      'subscription_created',
      'subscription_updated',
      'subscription_canceled',
      'subscription_payment_success',
      'subscription_payment_failed',
      -- Credit events
      'credits_purchased',
      'credits_expired',
      'credits_revoked_refund',
      'credits_revoked_account_deleted',
      'credits_revoked_subscription_canceled',
      'credits_granted_premium_signup',
      'credits_refunded_technical_failure',
      -- Manual/admin grant of promotional credits (source = 'promotion').
      -- Emitted by creditsService.grantPromotionalCredits.
      'credits_granted_promotion',
      -- Purchased AI credits (v2 pricing D8). Emitted by ai-credits.service.ts.
      'ai_credits_purchased',
      'ai_credits_revoked_refund'
    ));
END $$;
