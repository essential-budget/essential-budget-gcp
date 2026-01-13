-- Migration: Remove is_shared and is_public columns from budgets table
--
-- These columns are now redundant - access_type is the single source of truth:
-- - access_type = 1: Private (was is_public=FALSE, is_shared=FALSE)
-- - access_type = 2: Shared (was is_public=FALSE, is_shared=TRUE)
-- - access_type = 3: Public (was is_public=TRUE, is_shared=FALSE)
--
-- IMPORTANT: is_public on user_themes and icon_sets is NOT affected - those are
-- for theme/icon set publish status, completely unrelated to budget access.

-- ============================================================================
-- Step 1: Drop the sync trigger and function
-- ============================================================================

-- Drop the trigger that keeps is_public/is_shared in sync with access_type
DROP TRIGGER IF EXISTS trg_sync_access_type_flags ON public.budgets;

-- Drop the sync function
DROP FUNCTION IF EXISTS public.fn_sync_access_type_flags();

-- ============================================================================
-- Step 2: Drop indexes that reference is_public on budgets table
-- ============================================================================

-- Note: Only dropping BUDGETS indexes. Do NOT touch icon_sets or user_themes indexes!
DROP INDEX IF EXISTS idx_budgets_made_public_by;
DROP INDEX IF EXISTS idx_budgets_public;

-- ============================================================================
-- Step 3: Drop views that depend on is_public column
-- ============================================================================

-- Must drop in reverse dependency order
DROP VIEW IF EXISTS public.v_user_accessible_budgets;
DROP VIEW IF EXISTS public.v_budgets;

-- ============================================================================
-- Step 3b: Update fn_add_public_budget to use access_type instead of is_public
-- ============================================================================

DROP FUNCTION IF EXISTS fn_add_public_budget(UUID, UUID);

CREATE OR REPLACE FUNCTION public.fn_add_public_budget(p_user_id uuid, p_budget_id uuid) RETURNS uuid
LANGUAGE plpgsql
AS $$
DECLARE
  v_subscription_id UUID;
  v_is_public_budget BOOLEAN;
  v_is_owner BOOLEAN;
BEGIN
  -- Check if budget exists and is public (access_type = 3)
  SELECT (access_type = 3) INTO v_is_public_budget
  FROM budgets
  WHERE id = p_budget_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Budget not found';
  END IF;

  IF NOT v_is_public_budget THEN
    RAISE EXCEPTION 'Budget is not public';
  END IF;

  -- Check if user is an owner (owners don't need to add their own budget)
  -- NOTE: Changed from budgets.user_id to budget_access check
  SELECT EXISTS(
    SELECT 1 FROM budget_access
    WHERE budget_id = p_budget_id
      AND shared_with_user_id = p_user_id
      AND permission = 'owner'
      AND accepted_at IS NOT NULL
  ) INTO v_is_owner;

  IF v_is_owner THEN
    RAISE EXCEPTION 'Budget owners cannot add their own budgets';
  END IF;

  -- Create or update subscription
  INSERT INTO public_budget_users (budget_id, user_id)
  VALUES (p_budget_id, p_user_id)
  ON CONFLICT (budget_id, user_id)
  DO UPDATE SET
    subscribed_at = NOW(),
    updated_at = NOW()
  RETURNING id INTO v_subscription_id;

  RETURN v_subscription_id;
END;
$$;

COMMENT ON FUNCTION public.fn_add_public_budget(uuid, uuid) IS 'Add a public budget to user''s list. Validates that budget is public (access_type = 3) and user is not an owner (via budget_access).';

ALTER FUNCTION fn_add_public_budget(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_add_public_budget(UUID, UUID) TO db_app;

-- ============================================================================
-- Step 4: Update fn_make_budget_public to only use access_type
-- ============================================================================

-- Drop and recreate to ensure clean signature
DROP FUNCTION IF EXISTS fn_make_budget_public(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_make_budget_public(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS TABLE(deleted_share_count INTEGER) AS $$
DECLARE
  v_current_access_type SMALLINT;
  v_has_plaid_data BOOLEAN;
  v_share_count INTEGER;
  v_deleted_count INTEGER;
  v_updated_count INTEGER;
BEGIN
  -- Check budget state with ownership verification in single query
  -- This prevents information leakage about budgets user doesn't own
  SELECT b.access_type, b.plaid_data_present
  INTO v_current_access_type, v_has_plaid_data
  FROM budgets b
  INNER JOIN budget_access ba ON ba.budget_id = b.id
  WHERE b.id = p_budget_id
    AND ba.shared_with_user_id = p_user_id
    AND ba.permission = 'owner'
    AND ba.accepted_at IS NOT NULL;

  -- If no row returned, user is not owner (or budget doesn't exist)
  IF v_current_access_type IS NULL THEN
    RAISE EXCEPTION 'Only budget owners can make it public';
  END IF;

  IF v_current_access_type = 3 THEN
    RAISE EXCEPTION 'Budget is already public';
  END IF;

  IF v_has_plaid_data THEN
    RAISE EXCEPTION 'Cannot make budget public: budget contains Plaid data which cannot be shared publicly due to legal restrictions';
  END IF;

  -- Check total access count (legal requirement: only single-owner budgets can be made public)
  -- Multiple owners or any shared users block public conversion because:
  -- 1. Data entered by shared users could be published without their consent
  -- 2. Co-owners should agree before making budget public
  SELECT COUNT(*)::INTEGER INTO v_share_count
  FROM budget_access ba
  INNER JOIN budget_access owner_ba ON owner_ba.budget_id = ba.budget_id
  WHERE ba.budget_id = p_budget_id
    AND owner_ba.shared_with_user_id = p_user_id
    AND owner_ba.permission = 'owner'
    AND owner_ba.accepted_at IS NOT NULL;

  IF v_share_count > 1 THEN
    RAISE EXCEPTION 'Shared budgets cannot be made public.';
  END IF;

  -- Atomic RLS: Delete non-owner shares with ownership check embedded in WHERE
  -- (Should be 0 due to check above, but defense in depth)
  WITH deleted AS (
    DELETE FROM budget_access ba
    WHERE ba.budget_id = p_budget_id
      AND ba.permission != 'owner'
      AND EXISTS (
        SELECT 1 FROM budget_access owner_ba
        WHERE owner_ba.budget_id = p_budget_id
          AND owner_ba.shared_with_user_id = p_user_id
          AND owner_ba.permission = 'owner'
          AND owner_ba.accepted_at IS NOT NULL
      )
    RETURNING ba.id
  )
  SELECT COUNT(*)::INTEGER INTO v_deleted_count FROM deleted;

  -- Atomic RLS: Update budget with ownership check embedded in WHERE
  -- Only set access_type - no more is_public/is_shared columns
  WITH updated AS (
    UPDATE budgets b
    SET
      access_type = 3,
      made_public_by_user_id = p_user_id,
      made_public_at = NOW(),
      updated_at = NOW()
    WHERE b.id = p_budget_id
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = p_budget_id
          AND ba.shared_with_user_id = p_user_id
          AND ba.permission = 'owner'
          AND ba.accepted_at IS NOT NULL
      )
    RETURNING b.id
  )
  SELECT COUNT(*)::INTEGER INTO v_updated_count FROM updated;

  -- Verify update succeeded (defense in depth)
  IF v_updated_count = 0 THEN
    RAISE EXCEPTION 'Failed to update budget - permission denied';
  END IF;

  RETURN QUERY SELECT v_deleted_count;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_make_budget_public(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_public(UUID, UUID) TO db_app;

-- ============================================================================
-- Step 5: Update fn_make_budget_private to only use access_type
-- ============================================================================

DROP FUNCTION IF EXISTS fn_make_budget_private(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_make_budget_private(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS TABLE(removed_subscriber_user_id UUID) AS $$
DECLARE
  v_is_owner BOOLEAN;
  v_current_access_type SMALLINT;
BEGIN
  -- Verify user is an owner of this budget
  SELECT EXISTS(
    SELECT 1 FROM budget_access
    WHERE budget_id = p_budget_id
      AND shared_with_user_id = p_user_id
      AND permission = 'owner'
      AND accepted_at IS NOT NULL
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    RAISE EXCEPTION 'Only budget owners can change access level';
  END IF;

  -- Get current access type to check if we're transitioning from public
  SELECT access_type INTO v_current_access_type
  FROM budgets
  WHERE id = p_budget_id;

  -- If transitioning from public (access_type = 3), remove public budget subscribers
  IF v_current_access_type = 3 THEN
    -- Return the user IDs being removed (so API can send SSE notifications)
    RETURN QUERY
    DELETE FROM public_budget_users
    WHERE budget_id = p_budget_id
    RETURNING user_id;
  END IF;

  -- Update budget to private - only set access_type
  UPDATE budgets
  SET
    access_type = 1,
    updated_at = NOW()
  WHERE id = p_budget_id;

  RETURN;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION fn_make_budget_private(UUID, UUID) IS 'Change budget access to Private (owner only). When transitioning from Public, removes public_budget_users records and returns affected user IDs for SSE notifications.';

ALTER FUNCTION fn_make_budget_private(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_private(UUID, UUID) TO db_app;

-- ============================================================================
-- Step 6: Update fn_make_budget_shared to only use access_type
-- ============================================================================

DROP FUNCTION IF EXISTS fn_make_budget_shared(UUID, UUID);

CREATE OR REPLACE FUNCTION fn_make_budget_shared(
  p_user_id UUID,
  p_budget_id UUID
)
RETURNS TABLE(removed_subscriber_user_id UUID) AS $$
DECLARE
  v_is_owner BOOLEAN;
  v_current_access_type SMALLINT;
BEGIN
  -- Verify user is an owner of this budget
  SELECT EXISTS(
    SELECT 1 FROM budget_access
    WHERE budget_id = p_budget_id
      AND shared_with_user_id = p_user_id
      AND permission = 'owner'
      AND accepted_at IS NOT NULL
  ) INTO v_is_owner;

  IF NOT v_is_owner THEN
    RAISE EXCEPTION 'Only budget owners can change access level';
  END IF;

  -- Get current access type to check if we're transitioning from public
  SELECT access_type INTO v_current_access_type
  FROM budgets
  WHERE id = p_budget_id;

  -- If transitioning from public (access_type = 3), remove public budget subscribers
  IF v_current_access_type = 3 THEN
    -- Return the user IDs being removed (so API can send SSE notifications)
    RETURN QUERY
    DELETE FROM public_budget_users
    WHERE budget_id = p_budget_id
    RETURNING user_id;
  END IF;

  -- Update budget to shared - only set access_type
  UPDATE budgets
  SET
    access_type = 2,
    updated_at = NOW()
  WHERE id = p_budget_id;

  RETURN;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION fn_make_budget_shared(UUID, UUID) IS 'Change budget access to Shared (direct user sharing). When transitioning from Public, removes public_budget_users records and returns affected user IDs for SSE notifications.';

ALTER FUNCTION fn_make_budget_shared(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_make_budget_shared(UUID, UUID) TO db_app;

-- ============================================================================
-- Step 7: Create new indexes that use access_type instead
-- ============================================================================

-- Index for finding public budgets (replaces idx_budgets_public)
CREATE INDEX IF NOT EXISTS idx_budgets_access_type_public
  ON public.budgets USING btree (access_type)
  WHERE (access_type = 3);

-- Index for made_public_by queries (replaces idx_budgets_made_public_by)
CREATE INDEX IF NOT EXISTS idx_budgets_made_public_by_access_type
  ON public.budgets USING btree (made_public_by_user_id)
  WHERE ((access_type = 3) AND (made_public_by_user_id IS NOT NULL));

-- ============================================================================
-- Step 7b: Update fn_user_can_access_budget to use access_type instead of is_public
-- ============================================================================

DROP FUNCTION IF EXISTS fn_user_can_access_budget(UUID, UUID, TEXT);

CREATE OR REPLACE FUNCTION public.fn_user_can_access_budget(
  p_user_id uuid,
  p_budget_id uuid,
  p_required_permission text DEFAULT 'view'::text
) RETURNS boolean
LANGUAGE plpgsql STABLE
AS $$
DECLARE
  v_has_access BOOLEAN;
  v_is_public_budget BOOLEAN;
BEGIN
  -- Check if user is an owner via budget_access
  -- NOTE: Removed budgets.user_id check - budget_access is now the ONLY source of truth
  SELECT EXISTS(
    SELECT 1 FROM budget_access
    WHERE budget_id = p_budget_id
      AND shared_with_user_id = p_user_id
      AND permission = 'owner'
      AND accepted_at IS NOT NULL
      AND (expires_at IS NULL OR expires_at > NOW())
  ) INTO v_has_access;

  IF v_has_access THEN
    RETURN TRUE;
  END IF;

  -- Check if budget is public and user has added it
  -- Public budgets are always read-only (view permission only)
  IF p_required_permission = 'view' THEN
    -- Check if budget is public (access_type = 3)
    SELECT (access_type = 3) INTO v_is_public_budget
    FROM budgets
    WHERE id = p_budget_id;

    IF v_is_public_budget THEN
      -- Check if user has added this public budget to their list
      SELECT EXISTS(
        SELECT 1 FROM public_budget_users
        WHERE budget_id = p_budget_id AND user_id = p_user_id
      ) INTO v_has_access;

      IF v_has_access THEN
        RETURN TRUE;
      END IF;
    END IF;
  END IF;

  -- Check if budget is shared with user via direct sharing
  IF p_required_permission = 'view' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  ELSIF p_required_permission = 'edit' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND permission IN ('edit', 'owner')
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  ELSIF p_required_permission = 'owner' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_access
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  END IF;

  RETURN v_has_access;
END;
$$;

COMMENT ON FUNCTION fn_user_can_access_budget(UUID, UUID, TEXT) IS 'Check if a user can access a budget with the required permission level. Uses access_type = 3 to determine if budget is public.';

ALTER FUNCTION fn_user_can_access_budget(UUID, UUID, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_user_can_access_budget(UUID, UUID, TEXT) TO db_app;

-- ============================================================================
-- Step 7c: Update fn_user_can_view_theme to use access_type instead of is_public
-- ============================================================================
-- Note: t.is_public (theme's publish status) is CORRECT and unchanged
-- Only b.is_public (budget access) needs to change to b.access_type = 3

CREATE OR REPLACE FUNCTION public.fn_user_can_view_theme(p_user_id uuid, p_theme_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM user_themes t
    WHERE t.id = p_theme_id
      AND (
        t.user_id = p_user_id  -- Owner
        OR t.is_public = TRUE   -- Public theme (theme publish status - keep as is)
        OR EXISTS (             -- Has access via shared budget (budget_access)
          SELECT 1 FROM budgets b
          JOIN budget_access ba ON ba.budget_id = b.id
          WHERE b.theme_id = p_theme_id
            AND ba.shared_with_user_id = p_user_id
            AND ba.accepted_at IS NOT NULL
            AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        )
        OR EXISTS (             -- Has access via public budget subscription
          SELECT 1 FROM budgets b
          JOIN public_budget_users pbu ON pbu.budget_id = b.id
          WHERE b.theme_id = p_theme_id
            AND pbu.user_id = p_user_id
            AND b.access_type = 3  -- Changed from b.is_public = true
        )
      )
  );
END;
$$;

COMMENT ON FUNCTION public.fn_user_can_view_theme(uuid, uuid) IS
'Checks if user can view a theme. Access granted if: (1) user owns the theme, (2) theme is public, (3) user has access to a shared budget using the theme, or (4) user has subscribed to a public budget using the theme.';

ALTER FUNCTION fn_user_can_view_theme(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_user_can_view_theme(UUID, UUID) TO db_app;

-- ============================================================================
-- Step 7d: Update fn_user_can_view_icon_set to use access_type instead of is_public
-- ============================================================================
-- Note: s.is_public (icon set's publish status) is CORRECT and unchanged
-- Only b.is_public (budget access) needs to change to b.access_type = 3

CREATE OR REPLACE FUNCTION public.fn_user_can_view_icon_set(p_user_id uuid, p_icon_set_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM icon_sets s
    WHERE s.id = p_icon_set_id
      AND (
        s.creator_id = p_user_id  -- Owner
        OR s.is_public = TRUE      -- Public icon set (icon set publish status - keep as is)
        OR EXISTS (                -- Has access via shared budget (budget_access)
          SELECT 1 FROM budgets b
          JOIN budget_access ba ON ba.budget_id = b.id
          WHERE b.icon_set_id = p_icon_set_id
            AND ba.shared_with_user_id = p_user_id
            AND ba.accepted_at IS NOT NULL
            AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        )
        OR EXISTS (                -- Has access via public budget subscription
          SELECT 1 FROM budgets b
          JOIN public_budget_users pbu ON pbu.budget_id = b.id
          WHERE b.icon_set_id = p_icon_set_id
            AND pbu.user_id = p_user_id
            AND b.access_type = 3  -- Changed from b.is_public = true
        )
      )
  );
END;
$$;

COMMENT ON FUNCTION public.fn_user_can_view_icon_set(uuid, uuid) IS
'Checks if user can view an icon set. Access granted if: (1) user created the icon set, (2) icon set is public, (3) user has access to a shared budget using the icon set, or (4) user has subscribed to a public budget using the icon set.';

ALTER FUNCTION fn_user_can_view_icon_set(UUID, UUID) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_user_can_view_icon_set(UUID, UUID) TO db_app;

-- ============================================================================
-- Step 8: Drop the columns
-- ============================================================================

-- Now we can safely drop the redundant columns
ALTER TABLE public.budgets DROP COLUMN IF EXISTS is_shared;
ALTER TABLE public.budgets DROP COLUMN IF EXISTS is_public;

-- ============================================================================
-- Step 9: Recreate the views using access_type instead of is_public
-- ============================================================================

-- Recreate v_budgets view (now uses access_type instead of is_public)
-- Note: Removed isPub field since we now use acc (access_type) in the main Budget type
CREATE VIEW public.v_budgets AS
SELECT
  id,
  name AS nm,
  currency AS cur,
  is_ai_generated AS ai,
  is_integrated_ai AS "int",
  access_type AS acc
FROM public.budgets b;

ALTER VIEW public.v_budgets OWNER TO db_owner;
GRANT SELECT ON public.v_budgets TO db_app;

COMMENT ON VIEW public.v_budgets IS 'Budget view with field mappings. Uses access_type (1=Private, 2=Shared, 3=Public). NOTE: user_id removed - use budget_access to determine ownership.';

-- Recreate v_user_accessible_budgets view
CREATE VIEW public.v_user_accessible_budgets AS
SELECT
  b.id,
  b.nm,
  b.cur,
  b.ai,
  b."int",
  ba.shared_with_user_id AS viewer_user_id,
  'owner'::text AS access_type,
  'owner'::text AS permission
FROM public.v_budgets b
JOIN public.budget_access ba ON b.id = ba.budget_id
WHERE ba.permission = 'owner'::text
  AND ba.accepted_at IS NOT NULL

UNION ALL

SELECT
  b.id,
  b.nm,
  b.cur,
  b.ai,
  b."int",
  ba.shared_with_user_id AS viewer_user_id,
  'shared'::text AS access_type,
  ba.permission
FROM public.v_budgets b
JOIN public.budget_access ba ON b.id = ba.budget_id
WHERE ba.permission = ANY (ARRAY['edit'::text, 'view'::text])
  AND ba.accepted_at IS NOT NULL
  AND (ba.expires_at IS NULL OR ba.expires_at > now());

ALTER VIEW public.v_user_accessible_budgets OWNER TO db_owner;
GRANT SELECT ON public.v_user_accessible_budgets TO db_app;

COMMENT ON VIEW public.v_user_accessible_budgets IS 'All budgets accessible to users (owned or shared). NOTE: Ownership determined solely by budget_access.';
