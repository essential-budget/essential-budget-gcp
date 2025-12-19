-- Migration: 065_retain_published_content_and_ugc_consent.sql
-- Description: Combined migration for user content retention and UGC compliance
--
-- Changes:
-- 1. user_themes.user_id: ON DELETE CASCADE -> ON DELETE SET NULL (retain published themes)
-- 2. icon_sets.creator_id: ON DELETE CASCADE -> ON DELETE SET NULL (retain published icon sets)
-- 3. Add trigger to delete PRIVATE (unpublished) content when user is deleted
-- 4. Update fn_search_public_themes to use LEFT JOIN and handle NULL/hidden username
-- 5. Update fn_search_public_icon_sets to use LEFT JOIN and handle NULL/hidden username
-- 6. Fix fn_update_user to use correct user_settings table reference
-- 7. Create ugc_consent_log table for Google Play compliance

-- =====================================================
-- 1. user_themes.user_id - allow NULL and change FK
-- =====================================================

-- Make column nullable
ALTER TABLE user_themes ALTER COLUMN user_id DROP NOT NULL;

-- Drop existing FK and recreate with SET NULL
ALTER TABLE user_themes DROP CONSTRAINT IF EXISTS user_themes_user_id_fkey;
ALTER TABLE user_themes ADD CONSTRAINT user_themes_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN user_themes.user_id IS
  'Creator of the theme. NULL if user deleted their account (published themes are retained).';

-- =====================================================
-- 2. icon_sets.creator_id - allow NULL and change FK
-- =====================================================

-- Make column nullable
ALTER TABLE icon_sets ALTER COLUMN creator_id DROP NOT NULL;

-- Drop existing FK and recreate with SET NULL
ALTER TABLE icon_sets DROP CONSTRAINT IF EXISTS icon_sets_creator_id_fkey;
ALTER TABLE icon_sets ADD CONSTRAINT icon_sets_creator_id_fkey
  FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN icon_sets.creator_id IS
  'Creator of the icon set. NULL if user deleted their account (published icon sets are retained).';

-- =====================================================
-- 3. Trigger to delete PRIVATE content before user delete
--    (Public content stays with user_id = NULL)
-- =====================================================

CREATE OR REPLACE FUNCTION fn_cleanup_private_content_on_user_delete()
RETURNS TRIGGER AS $$
BEGIN
  -- Delete private (unpublished) themes that would now be orphaned
  DELETE FROM user_themes
  WHERE user_id = OLD.id AND is_public = FALSE;

  -- Delete private (unpublished) icon sets that would now be orphaned
  DELETE FROM icon_sets
  WHERE creator_id = OLD.id AND is_public = FALSE;

  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_cleanup_private_content_on_user_delete() OWNER TO db_owner;

-- Trigger runs BEFORE delete so it can use the user_id while it still exists
DROP TRIGGER IF EXISTS trg_cleanup_private_content_before_user_delete ON users;
CREATE TRIGGER trg_cleanup_private_content_before_user_delete
  BEFORE DELETE ON users
  FOR EACH ROW
  EXECUTE FUNCTION fn_cleanup_private_content_on_user_delete();

-- =====================================================
-- 4. Update fn_search_public_themes - use LEFT JOIN
--    Returns NULL for creator_username if:
--    - User was deleted (u.id IS NULL)
--    - User hid their profile (u.profile_visible = FALSE)
-- =====================================================

-- Drop ALL versions (different signatures may exist)
DROP FUNCTION IF EXISTS fn_search_public_themes(UUID, TEXT, TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS fn_search_public_themes(TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION fn_search_public_themes(
  p_user_id UUID,
  p_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular',
  p_limit INTEGER DEFAULT 20,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  creator_id UUID,
  creator_username TEXT,
  like_count INTEGER,
  download_count INTEGER,
  created_at TIMESTAMPTZ,
  is_liked BOOLEAN,
  is_bookmarked BOOLEAN,
  total_count BIGINT
) AS $$
BEGIN
  RETURN QUERY
  WITH filtered_themes AS (
    SELECT
      t.id,
      t.name,
      t.description,
      t.user_id as creator_id,
      -- Return NULL if user deleted OR profile hidden
      CASE
        WHEN u.id IS NULL THEN NULL
        WHEN u.profile_visible = FALSE THEN NULL
        ELSE u.username
      END as creator_username,
      t.like_count::INTEGER as like_count,
      t.download_count::INTEGER as download_count,
      t.created_at
    FROM user_themes t
    LEFT JOIN users u ON u.id = t.user_id
    WHERE t.is_public = TRUE
      AND (
        p_query IS NULL
        OR p_query = ''
        OR t.search_vector @@ plainto_tsquery('english', p_query)
        OR (u.search_vector IS NOT NULL AND u.search_vector @@ plainto_tsquery('english', p_query))
      )
  ),
  sorted_themes AS (
    SELECT
      ft.*,
      CASE WHEN l.theme_id IS NOT NULL THEN TRUE ELSE FALSE END as is_liked,
      CASE WHEN b.theme_id IS NOT NULL THEN TRUE ELSE FALSE END as is_bookmarked,
      COUNT(*) OVER() as total_count
    FROM filtered_themes ft
    LEFT JOIN theme_likes l ON l.theme_id = ft.id AND l.user_id = p_user_id
    LEFT JOIN theme_bookmarks b ON b.theme_id = ft.id AND b.user_id = p_user_id
    ORDER BY
      CASE WHEN p_sort_by = 'popular' THEN ft.download_count + ft.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'downloads' THEN ft.download_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'likes' THEN ft.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'recent' THEN ft.created_at END DESC NULLS LAST,
      ft.created_at DESC
    LIMIT p_limit
    OFFSET p_offset
  )
  SELECT * FROM sorted_themes;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_themes(UUID, TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_themes(UUID, TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- =====================================================
-- 5. Update fn_search_public_icon_sets - use LEFT JOIN
--    Returns NULL for creator_username if:
--    - User was deleted (u.id IS NULL)
--    - User hid their profile (u.profile_visible = FALSE)
-- =====================================================

-- Drop ALL versions (different signatures may exist)
DROP FUNCTION IF EXISTS fn_search_public_icon_sets(UUID, TEXT, TEXT, INTEGER, INTEGER);
DROP FUNCTION IF EXISTS fn_search_public_icon_sets(TEXT, TEXT, INTEGER, INTEGER);

CREATE OR REPLACE FUNCTION fn_search_public_icon_sets(
  p_user_id UUID,
  p_query TEXT DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'popular',
  p_limit INTEGER DEFAULT 20,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  description TEXT,
  icon_style TEXT,
  icon_count INTEGER,
  creator_id UUID,
  creator_username TEXT,
  like_count INTEGER,
  download_count INTEGER,
  created_at TIMESTAMPTZ,
  is_liked BOOLEAN,
  is_bookmarked BOOLEAN,
  total_count BIGINT
) AS $$
BEGIN
  RETURN QUERY
  WITH filtered_sets AS (
    SELECT
      i.id,
      i.name,
      i.description,
      i.icon_style,
      i.icon_count,
      i.creator_id,
      -- Return NULL if user deleted OR profile hidden
      CASE
        WHEN u.id IS NULL THEN NULL
        WHEN u.profile_visible = FALSE THEN NULL
        ELSE u.username
      END as creator_username,
      i.like_count,
      i.download_count,
      i.created_at
    FROM icon_sets i
    LEFT JOIN users u ON u.id = i.creator_id
    WHERE i.is_public = TRUE
      AND (
        p_query IS NULL
        OR p_query = ''
        OR i.search_vector @@ plainto_tsquery('english', p_query)
        OR (u.search_vector IS NOT NULL AND u.search_vector @@ plainto_tsquery('english', p_query))
      )
  ),
  sorted_sets AS (
    SELECT
      fs.*,
      CASE WHEN l.icon_set_id IS NOT NULL THEN TRUE ELSE FALSE END as is_liked,
      CASE WHEN b.icon_set_id IS NOT NULL THEN TRUE ELSE FALSE END as is_bookmarked,
      COUNT(*) OVER() as total_count
    FROM filtered_sets fs
    LEFT JOIN icon_set_likes l ON l.icon_set_id = fs.id AND l.user_id = p_user_id
    LEFT JOIN icon_set_bookmarks b ON b.icon_set_id = fs.id AND b.user_id = p_user_id
    ORDER BY
      CASE WHEN p_sort_by = 'popular' THEN fs.download_count + fs.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'downloads' THEN fs.download_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'likes' THEN fs.like_count END DESC NULLS LAST,
      CASE WHEN p_sort_by = 'recent' THEN fs.created_at END DESC NULLS LAST,
      fs.created_at DESC
    LIMIT p_limit
    OFFSET p_offset
  )
  SELECT * FROM sorted_sets;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION fn_search_public_icon_sets(UUID, TEXT, TEXT, INTEGER, INTEGER) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_search_public_icon_sets(UUID, TEXT, TEXT, INTEGER, INTEGER) TO db_app;

-- =====================================================
-- 6. Fix fn_update_user to use correct user_settings table
--    (Migration 064 incorrectly referenced a 'settings' table)
-- =====================================================

DROP FUNCTION IF EXISTS fn_update_user(UUID, TEXT, TEXT, JSONB, JSONB, TEXT);

CREATE OR REPLACE FUNCTION fn_update_user(
  p_user_id UUID,
  p_locale TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT NULL,
  p_email_preferences JSONB DEFAULT NULL,
  p_ai_preferences JSONB DEFAULT NULL,
  p_settings TEXT DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_ai_enabled BOOLEAN;
  v_reasoning_level TEXT;
  v_settings JSONB;
BEGIN
  -- Update user fields if provided
  IF p_locale IS NOT NULL THEN
    UPDATE users
    SET
      locale = COALESCE(p_locale, locale),
      updated_at = NOW()
    WHERE id = p_user_id;
  END IF;

  -- Update email preferences
  IF p_email_preferences IS NOT NULL THEN
    INSERT INTO email_preferences (
      user_id, opt_out_all, opt_out_service_updates, opt_out_features
    ) VALUES (
      p_user_id,
      COALESCE((p_email_preferences->>'optOut')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'svcUpdates')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'features')::BOOLEAN, false)
    )
    ON CONFLICT (user_id) DO UPDATE SET
      opt_out_all = EXCLUDED.opt_out_all,
      opt_out_service_updates = EXCLUDED.opt_out_service_updates,
      opt_out_features = EXCLUDED.opt_out_features,
      updated_at = NOW();
  END IF;

  -- Extract ai settings from ai_preferences if provided (for backwards compatibility)
  IF p_ai_preferences IS NOT NULL THEN
    v_ai_enabled := COALESCE((p_ai_preferences->>'aiEnabled')::BOOLEAN, true);
    v_reasoning_level := COALESCE(p_ai_preferences->>'reasoningLevel', 'low');

    -- Update or insert user_settings with ai preferences
    INSERT INTO user_settings (user_id, ai_enabled, ai_reasoning_level)
    VALUES (p_user_id, v_ai_enabled, v_reasoning_level)
    ON CONFLICT (user_id) DO UPDATE SET
      ai_enabled = EXCLUDED.ai_enabled,
      ai_reasoning_level = EXCLUDED.ai_reasoning_level,
      updated_at = NOW();
  END IF;

  -- Update settings (partial updates supported)
  IF p_settings IS NOT NULL THEN
    -- Cast TEXT to JSONB
    v_settings := p_settings::JSONB;

    INSERT INTO user_settings (
      user_id, last_selected_budget_id, planner_header_type, max_events_per_day, timezone, ai_enabled, ai_reasoning_level, use_integrated_ai, dismiss_history_limit_warning, dont_ask_ai_offers, remember_column_widths
    ) VALUES (
      p_user_id,
      (v_settings->>'bgt')::UUID,
      (v_settings->>'plnHd')::INTEGER,
      (v_settings->>'maxEvtDay')::INTEGER,
      v_settings->>'tz',
      (v_settings->>'aiEnabled')::BOOLEAN,
      v_settings->>'aiReasoningLevel',
      (v_settings->>'useIntegratedAI')::BOOLEAN,
      (v_settings->>'dismissHistoryLimitWarning')::BOOLEAN,
      (v_settings->>'dontAskAiOffers')::BOOLEAN,
      (v_settings->>'rmbColW')::BOOLEAN
    )
    ON CONFLICT (user_id) DO UPDATE SET
      last_selected_budget_id = CASE WHEN v_settings ? 'bgt' THEN EXCLUDED.last_selected_budget_id ELSE user_settings.last_selected_budget_id END,
      planner_header_type = CASE WHEN v_settings ? 'plnHd' THEN EXCLUDED.planner_header_type ELSE user_settings.planner_header_type END,
      max_events_per_day = CASE WHEN v_settings ? 'maxEvtDay' THEN EXCLUDED.max_events_per_day ELSE user_settings.max_events_per_day END,
      timezone = CASE WHEN v_settings ? 'tz' THEN EXCLUDED.timezone ELSE user_settings.timezone END,
      ai_enabled = CASE WHEN v_settings ? 'aiEnabled' THEN EXCLUDED.ai_enabled ELSE user_settings.ai_enabled END,
      ai_reasoning_level = CASE WHEN v_settings ? 'aiReasoningLevel' THEN EXCLUDED.ai_reasoning_level ELSE user_settings.ai_reasoning_level END,
      use_integrated_ai = CASE WHEN v_settings ? 'useIntegratedAI' THEN EXCLUDED.use_integrated_ai ELSE user_settings.use_integrated_ai END,
      dismiss_history_limit_warning = CASE WHEN v_settings ? 'dismissHistoryLimitWarning' THEN EXCLUDED.dismiss_history_limit_warning ELSE user_settings.dismiss_history_limit_warning END,
      dont_ask_ai_offers = CASE WHEN v_settings ? 'dontAskAiOffers' THEN EXCLUDED.dont_ask_ai_offers ELSE user_settings.dont_ask_ai_offers END,
      remember_column_widths = CASE WHEN v_settings ? 'rmbColW' THEN EXCLUDED.remember_column_widths ELSE user_settings.remember_column_widths END,
      updated_at = NOW();
  END IF;
END;
$$;

ALTER FUNCTION fn_update_user(UUID, TEXT, TEXT, JSONB, JSONB, TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_update_user(UUID, TEXT, TEXT, JSONB, JSONB, TEXT) TO db_app;

COMMENT ON FUNCTION fn_update_user IS
'Updates user profile, email preferences, AI preferences, and general settings.';

-- =====================================================
-- 7. Create UGC Consent Audit Log Table
--    Permanent audit trail for Google Play compliance
--    (Unlike audit_logs with 48h retention, this is never auto-cleaned)
-- =====================================================

CREATE TABLE IF NOT EXISTS ugc_consent_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Request context for compliance evidence
  ip_address VARCHAR(45) NOT NULL,
  user_agent TEXT,
  correlation_id VARCHAR(50),

  -- Timestamp of acceptance
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Ownership and permissions
ALTER TABLE ugc_consent_log OWNER TO db_owner;
GRANT SELECT, INSERT ON ugc_consent_log TO db_app;

-- Index for user lookup
CREATE INDEX IF NOT EXISTS idx_ugc_consent_log_user_id ON ugc_consent_log(user_id);

-- Index for compliance queries by date
CREATE INDEX IF NOT EXISTS idx_ugc_consent_log_accepted_at ON ugc_consent_log(accepted_at);

COMMENT ON TABLE ugc_consent_log IS
  'Permanent audit trail of UGC consent acceptance for Google Play compliance. Never auto-cleaned.';

COMMENT ON COLUMN ugc_consent_log.user_id IS
  'User who accepted the consent. CASCADE on delete to comply with data deletion requests.';

COMMENT ON COLUMN ugc_consent_log.ip_address IS
  'IP address at time of consent acceptance for compliance evidence.';

COMMENT ON COLUMN ugc_consent_log.accepted_at IS
  'Timestamp when user accepted the UGC/community content disclaimer.';
