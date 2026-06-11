-- Migration 072: Fix fn_track_onboarding_event referencing a dropped column
--
-- Migration 062 dropped user_settings.onboarding (the OnboardingChecklist UI
-- was deleted and nothing reads the column), but fn_track_onboarding_event
-- (migration 005) still wrote to it in its checklist branches. PL/pgSQL
-- bodies are not validated at definition time, so 062 applied cleanly and
-- the function only fails at runtime: every onboarding analytics event with
-- a checklist-mapped type (budget_created, account_added, category_added,
-- item_added, planner_viewed) has errored with 42703 "column onboarding
-- does not exist" since 062, silently dropping those analytics rows.
--
-- Found by the E2E suite running against a fresh-migrations database
-- (POST /api/onboarding/events 500s on budget creation).
--
-- Fix: recreate the function with the dead checklist branches removed.
-- The welcome_completed branch stays - user_settings.welcome_complete is
-- still live (see 062's header comment). The analytics INSERT is unchanged.
--
-- Idempotent: CREATE OR REPLACE with the same signature.

CREATE OR REPLACE FUNCTION fn_track_onboarding_event(
    p_user_id UUID,
    p_event_type VARCHAR(50),
    p_event_category VARCHAR(50) DEFAULT 'onboarding',
    p_page_path TEXT DEFAULT NULL,
    p_metadata JSONB DEFAULT '{}',
    p_session_id TEXT DEFAULT NULL,
    p_correlation_id VARCHAR(50) DEFAULT NULL
) RETURNS UUID AS $$
DECLARE
    v_event_id UUID;
BEGIN
    INSERT INTO user_behavior_analytics (
        user_id, event_type, event_category, page_path,
        metadata, session_id, correlation_id
    ) VALUES (
        p_user_id, p_event_type, p_event_category, p_page_path,
        p_metadata, p_session_id, p_correlation_id
    )
    RETURNING id INTO v_event_id;

    -- The onboarding-checklist updates that used to live here were removed:
    -- user_settings.onboarding was dropped in migration 062 along with the
    -- OnboardingChecklist UI. welcome_complete is still a live column.
    IF p_event_type = 'welcome_completed' THEN
        UPDATE user_settings
        SET welcome_complete = TRUE,
            updated_at = NOW()
        WHERE user_id = p_user_id;
    END IF;

    RETURN v_event_id;
END;
$$ LANGUAGE plpgsql;

ALTER FUNCTION fn_track_onboarding_event OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_track_onboarding_event TO db_app;

COMMENT ON FUNCTION fn_track_onboarding_event IS 'Tracks an onboarding event; updates welcome_complete for welcome_completed events';
