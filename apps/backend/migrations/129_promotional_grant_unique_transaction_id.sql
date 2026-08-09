-- Migration 129: fn_grant_promotional_credits - stop deriving the pack's
-- transaction_id from the clock (defect D-057).
--
-- Context
-- -------
-- Migration 124 built the promotional pack's unique id as
--
--   'promo_' || v_user_id || '_' || (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::BIGINT
--
-- i.e. millisecond resolution. Its own comment explains that clock_timestamp()
-- was chosen over NOW() precisely so two grants for one user CAN run inside one
-- transaction - but two consecutive calls routinely execute less than a
-- millisecond apart, produce the SAME id, and violate
-- credit_packs_transaction_id_key. Consequences:
--
--   * a real (if unlikely) failure mode for the admin function: a batch script
--     granting twice to the same user aborts mid-transaction;
--   * a flaky gate. promotional-credit-grant.test.ts ("mints a distinct pack
--     per call, including within one transaction") failed roughly two runs in
--     five on a fast machine, which is enough to hold every unrelated slice's
--     gate red.
--
-- Fix: derive the suffix from gen_random_uuid() instead of the clock. Uniqueness
-- then comes from the id itself rather than from the caller's timing, so the
-- function is correct no matter how fast consecutive grants run - inside one
-- transaction, across transactions, or across concurrent sessions.
--
-- Nothing else in the function changes. The prefix stays `promo_<user_id>_` so
-- existing rows, the admin docs, and the test's prefix assertion still hold; the
-- suffix was never parsed for a timestamp anywhere (verified repo-wide).
--
-- pgcrypto/gen_random_uuid: available natively from PostgreSQL 13 and already
-- relied on elsewhere in this schema (e.g. DEFAULT gen_random_uuid() primary
-- keys), so no extension is added here.
--
-- Idempotent: CREATE OR REPLACE.

CREATE OR REPLACE FUNCTION public.fn_grant_promotional_credits(
  p_user_email TEXT,
  p_credits    INT,
  p_reason     TEXT,
  p_granted_by TEXT
)
RETURNS TABLE(
  user_id          UUID,
  email            TEXT,
  credit_pack_id   UUID,
  credits_granted  INT,
  previous_balance INT,
  new_balance      INT,
  expires_at       TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_user_id  UUID;
  v_email    TEXT;
  v_previous INT;
  v_pack_id  UUID;
  v_expires  TIMESTAMPTZ;
BEGIN
  IF p_credits IS NULL OR p_credits <= 0 THEN
    RAISE EXCEPTION 'Credit amount must be a positive integer, got: %', p_credits;
  END IF;

  IF p_reason IS NULL OR btrim(p_reason) = '' THEN
    RAISE EXCEPTION 'A reason is required for the audit trail';
  END IF;

  IF p_granted_by IS NULL OR btrim(p_granted_by) = '' THEN
    RAISE EXCEPTION 'A granted-by identifier is required for the audit trail';
  END IF;

  SELECT u.id, u.email INTO v_user_id, v_email
  FROM users u
  WHERE lower(u.email) = lower(p_user_email);

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'User not found with email: %', p_user_email;
  END IF;

  -- Serialize concurrent grants for the same user so the ceiling check below is
  -- not check-then-act. Same idiom as fn_check_budget_creation_limit (migration 035).
  -- This covers grant-vs-grant, which is the realistic race (a re-run of the
  -- admin command). It does not serialize against a Paddle purchase landing at
  -- the same instant; that gap is pre-existing in the purchase path, which
  -- checks the ceiling in TypeScript without a lock.
  PERFORM pg_advisory_xact_lock(hashtext('credit_grant_' || v_user_id::text));

  -- Active-pack filter matches creditPackRepository.findActiveByUserId exactly.
  SELECT COALESCE(SUM(cp.credits_remaining), 0)::INT INTO v_previous
  FROM credit_packs cp
  WHERE cp.user_id = v_user_id
    AND cp.revoked_at IS NULL
    AND cp.expires_at > NOW()
    AND cp.credits_remaining > 0;

  IF v_previous + p_credits > 10000 THEN
    RAISE EXCEPTION
      'Grant would exceed the maximum balance of 10000 credits. User currently holds %.',
      v_previous;
  END IF;

  v_expires := NOW() + INTERVAL '90 days';

  INSERT INTO credit_packs (
    user_id,
    user_email,
    credits_purchased,
    credits_remaining,
    price_id,
    amount_paid,
    currency,
    transaction_id,
    source,
    expires_at
  ) VALUES (
    v_user_id,
    v_email,
    p_credits,
    p_credits,
    'manual_grant',
    0,
    'USD',
    -- gen_random_uuid(), not a timestamp (D-057): every call mints a new pack,
    -- so the id must be unique per CALL. A clock-derived suffix collides
    -- whenever two grants for one user land inside the same millisecond, which
    -- is the normal case for consecutive calls.
    'promo_' || v_user_id || '_' || gen_random_uuid(),
    'promotion',
    v_expires
  )
  RETURNING id INTO v_pack_id;

  -- Record $0 explicitly: we know with certainty no money moved. NULL is
  -- reserved for "amount not captured". Mirrors the TypeScript that this
  -- function replaces.
  INSERT INTO financial_audit_log (
    user_id,
    user_email,
    event_type,
    amount,
    currency,
    credit_pack_id,
    event_data
  ) VALUES (
    v_user_id,
    v_email,
    'credits_granted_promotion',
    0,
    'USD',
    v_pack_id,
    jsonb_build_object(
      'credits', p_credits,
      'reason', p_reason,
      'grantedBy', p_granted_by
    )
  );

  RETURN QUERY SELECT
    v_user_id,
    v_email,
    v_pack_id,
    p_credits,
    v_previous,
    v_previous + p_credits,
    v_expires;
END;
$$;

COMMENT ON FUNCTION public.fn_grant_promotional_credits(TEXT, INT, TEXT, TEXT) IS
  'Grant promotional icon credits to a user by email. Creates a promotion credit pack (90-day expiry) and a credits_granted_promotion audit entry in one transaction. Raises if the user does not exist, the amount is not positive, the reason or granted-by is blank, or the grant would exceed the 10000 credit ceiling. Every call mints a new pack: it is not idempotent, and the pack transaction_id carries a random suffix so consecutive grants never collide.';

ALTER FUNCTION public.fn_grant_promotional_credits(TEXT, INT, TEXT, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_grant_promotional_credits(TEXT, INT, TEXT, TEXT) TO db_app;
