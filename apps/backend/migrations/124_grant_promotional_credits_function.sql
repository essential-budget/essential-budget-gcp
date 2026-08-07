-- Migration 124: fn_grant_promotional_credits - own the manual credit grant in the database.
--
-- Context
-- -------
-- A manual/admin credit grant (goodwill, support gesture, marketing) writes two
-- rows: a credit_packs row with source = 'promotion', and a matching
-- `credits_granted_promotion` row in financial_audit_log. Until now that logic
-- lived only in TypeScript (creditsService.grantPromotionalCredits plus the pure
-- buildPromotionalGrantPlan helper), so the only way to make a grant was to run
-- a Bun script inside the backend-admin Cloud Run Job.
--
-- Manual premium has always worked the other way round: fn_grant_manual_premium
-- and fn_revoke_manual_premium (migration 001) own the logic and the admin CLI
-- is a thin wrapper over them, so an operator can also run them straight from
-- Cloud SQL Studio. This migration gives credits the same shape:
--
--   SELECT * FROM fn_grant_promotional_credits(
--     'user@example.com', 1000, 'Support ticket #123', 'admin@example.com'
--   );
--
-- creditsService.grantPromotionalCredits is refactored in the same change to
-- call this function instead of reimplementing the writes, so the grant has
-- exactly one implementation. The service keeps only what SQL cannot do: the
-- best-effort SSE balance push over Redis.
--
-- Behaviour notes
-- ---------------
-- * The function body is one transaction, so the pack and the audit row commit
--   together or not at all.
-- * Invalid input raises rather than writing nothing silently, matching the
--   fn_grant_manual_premium convention.
-- * 10000 mirrors CREDIT_CONSTANTS.MAX_BALANCE and 90 days mirrors
--   CREDIT_CONSTANTS.EXPIRATION_DAYS (packages/shared/src/schemas/credits.schema.ts).
--   Both are duplicated at the database boundary for the same reason the
--   financial_audit_log event_type CHECK constraint is: the database is the last
--   line of defence for a financial invariant, and a caller that bypasses the
--   service must not be able to violate it.
-- * Email matching is case-insensitive, matching userRepository.findByEmail and
--   the documented behaviour of admin-grant-credits.ts. (fn_grant_manual_premium
--   is case-sensitive; that difference is pre-existing and left alone here.)
--
-- Idempotent: CREATE OR REPLACE. Note this is NOT an idempotent *grant* - every
-- call mints a new credit pack, exactly like the script it replaces.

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
    -- clock_timestamp(), not NOW(): NOW() is the transaction start and would
    -- collide on the UNIQUE index if two grants for one user ran in the same
    -- transaction.
    'promo_' || v_user_id || '_' || (EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::BIGINT,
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
  'Grant promotional icon credits to a user by email. Creates a promotion credit pack (90-day expiry) and a credits_granted_promotion audit entry in one transaction. Raises if the user does not exist, the amount is not positive, the reason or granted-by is blank, or the grant would exceed the 10000 credit ceiling. Every call mints a new pack: it is not idempotent.';

ALTER FUNCTION public.fn_grant_promotional_credits(TEXT, INT, TEXT, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_grant_promotional_credits(TEXT, INT, TEXT, TEXT) TO db_app;
