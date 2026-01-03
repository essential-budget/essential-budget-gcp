-- Migration: Budget Sharing Premium Restrictions
--
-- Adds:
-- 1. fn_budget_has_premium_owner - Check if any owner of a budget has premium
--
-- Used to implement read-only mode for shared budgets when no owner has premium.

-- =============================================================================
-- FUNCTION: fn_budget_has_premium_owner
-- =============================================================================
-- Checks if at least one owner of the specified budget has an active premium
-- subscription (either via manual override or paid subscription).
--
-- Returns TRUE if any accepted owner has premium, FALSE otherwise.
-- =============================================================================

CREATE OR REPLACE FUNCTION fn_budget_has_premium_owner(
  p_budget_id UUID
)
RETURNS BOOLEAN AS $$
  SELECT EXISTS(
    SELECT 1
    FROM budget_access ba
    WHERE ba.budget_id = p_budget_id
      AND ba.permission = 'owner'
      AND ba.accepted_at IS NOT NULL
      AND fn_user_has_premium(ba.shared_with_user_id)
  );
$$ LANGUAGE sql STABLE;

-- Set ownership and permissions
ALTER FUNCTION fn_budget_has_premium_owner(UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_budget_has_premium_owner(UUID) TO db_app;

COMMENT ON FUNCTION fn_budget_has_premium_owner IS
'Checks if at least one accepted owner of the budget has an active premium subscription.
Used to determine if shared budgets should be in read-only mode.';
