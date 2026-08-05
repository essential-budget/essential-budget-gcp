-- 113: AI budget window becomes caller-supplied (anniversary windows).
--
-- Owner rule (2026-07-29, defect log D-002/D-003): the unified monthly AI
-- dollar budget resets on the user's premium activation day-of-month (the
-- billing anniversary), not the calendar 1st. The window start is resolved in
-- the application (AIUsageRepository.getAllowanceWindow, which also holds the
-- never-premium fallback to the signup day), so the function now takes the
-- window start as a parameter instead of hardcoding date_trunc('month').
--
-- The old two-argument signature must be dropped explicitly: CREATE OR
-- REPLACE with a different argument list would create an overload beside it,
-- and the stale calendar-month version would keep matching old callers.

DROP FUNCTION IF EXISTS public.fn_check_monthly_ai_budget(uuid, numeric);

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
  image_count bigint
)
    LANGUAGE plpgsql STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 1), 0) <= p_limit_cents AS allowed,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 1), 0) AS used_cents,
    p_limit_cents AS limit_cents,
    GREATEST(0, p_limit_cents - COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 1), 0)) AS remaining_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 1 AND au.billing_source = 1), 0) AS text_cost_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 2 AND au.billing_source = 1), 0) AS image_cost_cents,
    COUNT(*) FILTER (WHERE au.billing_source = 1) AS request_count,
    COALESCE(SUM(au.image_count) FILTER (WHERE au.billing_source = 1), 0) AS image_count
  FROM ai_usage au
  WHERE au.user_id = p_user_id
    AND au.created_at >= p_window_start;
END;
$$;

ALTER FUNCTION public.fn_check_monthly_ai_budget(uuid, numeric, timestamptz) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_check_monthly_ai_budget(uuid, numeric, timestamptz) TO db_app;
