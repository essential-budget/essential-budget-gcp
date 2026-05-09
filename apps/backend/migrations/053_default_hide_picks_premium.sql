-- Migration 053: Default Picks tab to hidden for Premium users
--
-- Picks is an affiliate-supported feature that funds the free tier. The product
-- decision is that Premium subscribers should not see the tab by default; they
-- can opt in by toggling "Hide Picks Tab" off in Settings.
--
-- The visibility gate at TabsContainer.tsx:216 already supports this behavior
-- when user_settings.hide_offers = true. This migration updates the default and
-- backfills existing Premium users.
--
-- Two changes:
--   1. Backfill: existing rows where the user has an active Premium subscription
--      and hide_offers is at the historical default (false) are flipped to true.
--   2. Flip the column default from false to true so newly inserted user_settings
--      rows start hidden. Free users are unaffected because the visibility gate
--      short-circuits on canAccessPremiumFeatures.
--
-- Edge case: a Premium user who explicitly toggled "Hide Picks Tab" on and then
-- back off would have hide_offers = false (indistinguishable from never-touched).
-- This migration cannot tell those rows apart and treats both as "default";
-- such a user will need to re-toggle in Settings to restore visibility.

-- 1. Backfill existing Premium users
UPDATE user_settings us
SET hide_offers = true
WHERE us.hide_offers = false
  AND EXISTS (
    SELECT 1 FROM subscriptions s
    WHERE s.user_id = us.user_id
      AND s.status = 'active'
      AND s.tier = 'premium'
  );

-- 2. Flip the column default for new rows
ALTER TABLE user_settings ALTER COLUMN hide_offers SET DEFAULT true;

COMMENT ON COLUMN public.user_settings.hide_offers IS 'When true, hide the Picks tab from the bottom navigation. Default true. The visibility gate also requires the user to have an active Premium subscription, so the value is irrelevant for free users.';
