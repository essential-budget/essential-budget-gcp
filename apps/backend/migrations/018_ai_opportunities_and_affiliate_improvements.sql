-- Migration: AI Opportunities and Affiliate Improvements
-- Description: Comprehensive updates for AI-enhanced opportunity detection
-- Author: System
-- Date: 2025-11-03
--
-- This migration consolidates multiple related changes:
-- 1. Add AI consent setting for opportunity detection
-- 2. Update v_settings view to expose AI consent setting
-- 3. Expand affiliate categories for better matching
-- 4. Add deterministic trigger columns and indexes for fast filtering
-- 5. Fix fn_update_user to persist AI consent setting

-- ====================================================================
-- PART 1: Add AI consent field to user_settings
-- ====================================================================

ALTER TABLE user_settings
  ADD COLUMN IF NOT EXISTS dont_ask_ai_opportunities BOOLEAN DEFAULT false;

COMMENT ON COLUMN user_settings.dont_ask_ai_opportunities IS 'When true, user has consented to AI-enhanced opportunity detection and won''t be prompted again. When false, user will see consent modal before AI analysis.';

-- ====================================================================
-- PART 2: Update v_settings view to expose AI consent setting
-- ====================================================================

-- Drop and recreate v_settings view with new field
-- (Can't use CREATE OR REPLACE when changing column order)
DROP VIEW IF EXISTS v_settings;

CREATE VIEW v_settings AS
SELECT
  us.user_id AS user_id,
  us.user_id AS id,
  us.last_selected_budget_id AS bgt,
  us.planner_header_type AS "plnHd",
  us.max_events_per_day AS "maxEvtDay",
  us.timezone AS tz,
  us.ai_enabled AS "aiEnabled",
  us.ai_reasoning_level AS "aiReasoningLevel",
  us.use_integrated_ai AS "useIntegratedAI",
  us.dismiss_history_limit_warning AS "dismissHistoryLimitWarning",
  us.dont_ask_ai_opportunities AS "dontAskAiOpps",

  -- Email preferences as nested object
  json_build_object(
    'optOut', ep.opt_out_all,
    'svcUpdates', ep.opt_out_service_updates,
    'features', ep.opt_out_features
  ) AS "emlPref"

FROM user_settings us
LEFT JOIN email_preferences ep ON us.user_id = ep.user_id;

COMMENT ON VIEW v_settings IS 'User settings with wire format field names (abbreviated)';

-- ====================================================================
-- PART 3: Expand affiliate categories
-- ====================================================================

-- Drop the old CHECK constraint
ALTER TABLE affiliates DROP CONSTRAINT IF EXISTS affiliates_category_check;

-- Add new CHECK constraint with expanded categories
ALTER TABLE affiliates ADD CONSTRAINT affiliates_category_check CHECK (
  category IN (
    -- Banking
    'banking',
    'high-yield-savings',

    -- Investing
    'micro-investing',
    'robo-advisor',
    'trading',
    'real-estate-investing',
    'precious-metals',

    -- Business
    'business-banking',
    'business-tools',

    -- Debt & Loans
    'personal-loans',
    'student-loans',
    'auto-loans',
    'mortgages',
    'home-equity',

    -- Insurance & Protection
    'life-insurance',
    'home-warranty',
    'home-insurance',

    -- Other
    'estate-planning',
    'tax-prep',

    -- Legacy categories (kept for backwards compatibility)
    'loans',
    'investing',
    'subscriptions',
    'debt',
    'tax',
    'business',
    'saas',
    'retail',
    'real-estate'
  )
);

COMMENT ON CONSTRAINT affiliates_category_check ON affiliates IS
  'Allowed categories - specific categories enable better opportunity matching (max 2 per category)';

-- ====================================================================
-- PART 4: Add deterministic trigger columns and indexes
-- ====================================================================

-- Add new columns for deterministic triggers
ALTER TABLE affiliates
  ADD COLUMN IF NOT EXISTS trigger_keywords TEXT[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS trigger_min_total_balance INTEGER, -- in cents
  ADD COLUMN IF NOT EXISTS trigger_min_checking_balance INTEGER, -- in cents
  ADD COLUMN IF NOT EXISTS trigger_min_savings_balance INTEGER, -- in cents
  ADD COLUMN IF NOT EXISTS trigger_min_monthly_surplus INTEGER, -- in cents
  ADD COLUMN IF NOT EXISTS trigger_min_monthly_expense INTEGER, -- in cents, for specific expense types
  ADD COLUMN IF NOT EXISTS trigger_target_categories TEXT[] DEFAULT '{}', -- Budget categories that indicate relevance
  ADD COLUMN IF NOT EXISTS trigger_item_type TEXT CHECK (trigger_item_type IN ('income', 'expense', 'any', NULL)); -- Filter by item type

-- Enable PostgreSQL extensions for text search
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- GIN indexes for fast array overlap queries (O(1) complexity)
CREATE INDEX IF NOT EXISTS idx_affiliates_trigger_keywords_gin
  ON affiliates USING GIN (trigger_keywords);

CREATE INDEX IF NOT EXISTS idx_affiliates_trigger_categories_gin
  ON affiliates USING GIN (trigger_target_categories);

-- B-tree indexes for balance threshold range queries (O(log n) complexity)
CREATE INDEX IF NOT EXISTS idx_affiliates_min_total_balance
  ON affiliates(trigger_min_total_balance)
  WHERE trigger_min_total_balance IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_affiliates_min_checking_balance
  ON affiliates(trigger_min_checking_balance)
  WHERE trigger_min_checking_balance IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_affiliates_min_savings_balance
  ON affiliates(trigger_min_savings_balance)
  WHERE trigger_min_savings_balance IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_affiliates_min_monthly_surplus
  ON affiliates(trigger_min_monthly_surplus)
  WHERE trigger_min_monthly_surplus IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_affiliates_min_monthly_expense
  ON affiliates(trigger_min_monthly_expense)
  WHERE trigger_min_monthly_expense IS NOT NULL;

-- Create text normalization function
CREATE OR REPLACE FUNCTION fn_normalize_text(text_input TEXT)
RETURNS TEXT AS $$
BEGIN
  IF text_input IS NULL THEN
    RETURN NULL;
  END IF;

  -- 1. Lowercase
  -- 2. Replace multiple spaces with single space
  -- 3. Trim leading/trailing spaces
  RETURN TRIM(regexp_replace(LOWER(text_input), '\s+', ' ', 'g'));
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Add column comments
COMMENT ON COLUMN affiliates.trigger_keywords IS 'Array of normalized keywords to match against item names (case-insensitive, single spaces). Example: [''car payment'', ''auto loan'', ''vehicle loan'']';
COMMENT ON COLUMN affiliates.trigger_min_total_balance IS 'Minimum total account balance required to show this opportunity (in cents). Example: 100000 = $1,000';
COMMENT ON COLUMN affiliates.trigger_min_checking_balance IS 'Minimum checking account balance required (in cents). Example: 100000 = $1,000 for high-yield savings';
COMMENT ON COLUMN affiliates.trigger_min_savings_balance IS 'Minimum savings account balance required (in cents). Example: 500000 = $5,000 for CDs';
COMMENT ON COLUMN affiliates.trigger_min_monthly_surplus IS 'Minimum monthly budget surplus required (in cents). Example: 10000 = $100/month for investment apps';
COMMENT ON COLUMN affiliates.trigger_min_monthly_expense IS 'Minimum monthly expense in matching categories (in cents). Example: 5000 = $50/month in subscriptions for subscription management tools';
COMMENT ON COLUMN affiliates.trigger_target_categories IS 'Budget categories that indicate this opportunity is relevant. Example: [''Transportation'', ''Auto & Transport''] for auto refinancing';
COMMENT ON COLUMN affiliates.trigger_item_type IS 'Filter opportunities by item type: ''income'' (business banking), ''expense'' (refinancing), or ''any'' (general)';

COMMENT ON FUNCTION fn_normalize_text IS 'Normalize text for case-insensitive matching. Converts to lowercase, trims whitespace, and replaces multiple spaces with single space. Used for keyword matching in deterministic opportunity detection.';

-- ====================================================================
-- PART 5: Fix fn_update_user to handle AI consent setting
-- ====================================================================

CREATE OR REPLACE FUNCTION fn_update_user(
  p_user_id UUID,
  p_display_name TEXT DEFAULT NULL,
  p_locale TEXT DEFAULT NULL,
  p_timezone TEXT DEFAULT NULL,
  p_email_preferences JSONB DEFAULT NULL,
  p_ai_preferences JSONB DEFAULT NULL,
  p_settings TEXT DEFAULT NULL
)
RETURNS VOID AS $$
DECLARE
  v_ai_enabled BOOLEAN;
  v_reasoning_level TEXT;
  v_settings JSONB;
BEGIN
  -- Update user fields if provided (note: timezone moved to user_settings)
  IF p_display_name IS NOT NULL OR p_locale IS NOT NULL THEN
    UPDATE users
    SET
      display_name = COALESCE(p_display_name, display_name),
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
  -- FIXED: Added dont_ask_ai_opportunities to support AI consent setting
  IF p_settings IS NOT NULL THEN
    -- Cast TEXT to JSONB
    v_settings := p_settings::JSONB;

    INSERT INTO user_settings (
      user_id,
      last_selected_budget_id,
      planner_header_type,
      max_events_per_day,
      timezone,
      ai_enabled,
      ai_reasoning_level,
      use_integrated_ai,
      dismiss_history_limit_warning,
      dont_ask_ai_opportunities  -- ADDED: Support for AI consent setting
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
      (v_settings->>'dontAskAiOpps')::BOOLEAN  -- ADDED: Support for AI consent setting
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
      dont_ask_ai_opportunities = CASE WHEN v_settings ? 'dontAskAiOpps' THEN EXCLUDED.dont_ask_ai_opportunities ELSE user_settings.dont_ask_ai_opportunities END,  -- ADDED: Support for AI consent setting
      updated_at = NOW();
  END IF;
END;
$$ LANGUAGE plpgsql;

COMMENT ON FUNCTION fn_update_user IS 'Update user profile, email preferences, and settings. Supports partial updates for all fields.';
