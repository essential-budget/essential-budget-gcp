-- Migration 102: Remove the in-app behavioral / onboarding analytics
--
-- The product no longer collects in-app behavioral analytics. The
-- user_behavior_analytics table (migration 005) recorded page views, feature
-- usage, and onboarding-funnel events keyed to the user. All of it is being
-- removed: the collection endpoints, the repository, and the retention cron
-- job are deleted in the same change (see onboarding.routes.ts,
-- repositories/index.ts, cron-jobs.ts), and this migration drops the schema.
--
-- Background:
--   - Both funnel views (v_onboarding_funnel, v_daily_onboarding_metrics) were
--     already dropped in migration 009, so there are no views to drop here.
--   - fn_track_onboarding_event (005, last recreated in 072) wrote the table.
--     Its only side effect beyond the INSERT was setting
--     user_settings.welcome_complete for 'welcome_completed' events; that flag
--     is still set directly by the POST /api/onboarding/complete-welcome route,
--     so dropping this function does not affect the welcome flow.
--   - fn_cleanup_old_user_behavior_analytics (030) was the 180-day retention
--     job's cleanup function.
--   - The four admin_onboarding_* reporting functions (009) read the table;
--     admin_onboarding_completion_rates and admin_onboarding_retention call
--     admin_onboarding_funnel, so they are dropped first.
--   - user_settings.welcome_complete is unaffected and stays.
--
-- Idempotent: uses DROP ... IF EXISTS so the migration is safe to re-run.

-- Step 1: drop the admin reporting functions that call admin_onboarding_funnel.
DROP FUNCTION IF EXISTS public.admin_onboarding_retention(TEXT);
DROP FUNCTION IF EXISTS public.admin_onboarding_completion_rates(TEXT);

-- Step 2: drop the admin reporting functions that read the table directly.
DROP FUNCTION IF EXISTS public.admin_onboarding_daily_metrics(TEXT);
DROP FUNCTION IF EXISTS public.admin_onboarding_funnel(TEXT);

-- Step 3: drop the writer and the retention-cleanup function.
DROP FUNCTION IF EXISTS public.fn_track_onboarding_event(UUID, VARCHAR, VARCHAR, TEXT, JSONB, TEXT, VARCHAR);
DROP FUNCTION IF EXISTS public.fn_cleanup_old_user_behavior_analytics(INTEGER);

-- Step 4: drop the table. CASCADE also removes its indexes and the outbound
-- foreign key to users; no dependent views remain (dropped in migration 009).
DROP TABLE IF EXISTS public.user_behavior_analytics CASCADE;
