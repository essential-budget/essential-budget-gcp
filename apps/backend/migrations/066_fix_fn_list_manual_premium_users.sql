-- Migration 066: Fix fn_list_manual_premium_users after the Paddle migration.
--
-- The original function (001_initial_schema.sql) references
-- subscriptions.stripe_subscription_id, a column that does not exist in the
-- current schema (billing is Paddle; the column is subscription_id). plpgsql
-- bodies are only validated at execution time, so the function has failed with
-- 42703 (undefined column) on every call since the schema moved to Paddle.
--
-- This re-creates it against the current schema and aligns the "has an active
-- subscription" semantics with fn_user_has_premium (status + tier check). The
-- output column is renamed stripe-agnostically (has_stripe_subscription ->
-- has_active_subscription), which requires a DROP (CREATE OR REPLACE cannot
-- change RETURNS TABLE column names). Callers: only the admin CLI
-- apps/backend/scripts/admin-premium.ts (via scripts/database/prod/list-premium.sh).

DROP FUNCTION IF EXISTS public.fn_list_manual_premium_users();

CREATE FUNCTION public.fn_list_manual_premium_users()
RETURNS TABLE(
  user_id uuid,
  email text,
  has_active_subscription boolean,
  reason text,
  granted_at timestamp with time zone,
  granted_by text
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    u.id,
    u.email,
    EXISTS(
      SELECT 1 FROM subscriptions s
      WHERE s.user_id = u.id
        AND s.status IN ('active', 'premium', 'trial')
        AND s.tier IN ('premium', 'enterprise')
    ) as has_active_subscription,
    u.manual_premium_reason,
    u.manual_premium_set_at,
    u.manual_premium_set_by
  FROM users u
  WHERE u.manual_premium_override = true
  ORDER BY u.manual_premium_set_at DESC;
END;
$$;

ALTER FUNCTION public.fn_list_manual_premium_users() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_list_manual_premium_users() TO db_app;
