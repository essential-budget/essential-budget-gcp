-- ============================================================================
-- FIX fn_user_can_view_theme AND fn_user_can_view_icon_set FOR PUBLIC BUDGETS
-- ============================================================================
-- Problem: Both functions only check budget_access for shared budget access,
-- but don't check public_budget_users for public budget access.
-- This causes themes and icon sets to not load for public budget viewers.
--
-- Solution: Add check for public_budget_users to allow access when user
-- has subscribed to a public budget that uses the theme/icon set.
-- ============================================================================

-- Fix fn_user_can_view_theme
CREATE OR REPLACE FUNCTION public.fn_user_can_view_theme(p_user_id uuid, p_theme_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM user_themes t
    WHERE t.id = p_theme_id
      AND (
        t.user_id = p_user_id  -- Owner
        OR t.is_public = TRUE   -- Public theme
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
            AND b.is_public = true
        )
      )
  );
END;
$$;

COMMENT ON FUNCTION public.fn_user_can_view_theme(uuid, uuid) IS
'Checks if user can view a theme. Access granted if: (1) user owns the theme, (2) theme is public, (3) user has access to a shared budget using the theme, or (4) user has subscribed to a public budget using the theme.';

-- Fix fn_user_can_view_icon_set
CREATE OR REPLACE FUNCTION public.fn_user_can_view_icon_set(p_user_id uuid, p_icon_set_id uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE
    AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM icon_sets s
    WHERE s.id = p_icon_set_id
      AND (
        s.creator_id = p_user_id  -- Owner
        OR s.is_public = TRUE      -- Public icon set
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
            AND b.is_public = true
        )
      )
  );
END;
$$;

COMMENT ON FUNCTION public.fn_user_can_view_icon_set(uuid, uuid) IS
'Checks if user can view an icon set. Access granted if: (1) user created the icon set, (2) icon set is public, (3) user has access to a shared budget using the icon set, or (4) user has subscribed to a public budget using the icon set.';
