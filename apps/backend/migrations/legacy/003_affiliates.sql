-- ============================================================================
-- AFFILIATES FEATURE
-- ============================================================================
-- This migration contains all database objects for the affiliate offers feature:
-- - Affiliate program information and configuration
-- - Analytics tracking for offer performance
-- - Deterministic triggers for fast offer matching
-- - Performance views for data-driven optimization
--
-- Merged from migrations 015, 016, and parts of 018

-- Enable required PostgreSQL extensions
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ============================================================================
-- AFFILIATES TABLE
-- ============================================================================

-- Affiliates table: Stores all affiliate program data
CREATE TABLE affiliates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Identity
  affiliate_id TEXT NOT NULL UNIQUE, -- e.g., "hysa-cit-bank"
  name TEXT NOT NULL, -- e.g., "CIT Bank"
  partner TEXT NOT NULL, -- e.g., "CIT Bank"

  -- Classification
  category TEXT NOT NULL CHECK (category IN (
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
  )),
  tier INTEGER NOT NULL CHECK (tier IN (0, 1, 2, 3)), -- 0 = no MAU required

  -- Commission
  commission_amount INTEGER NOT NULL, -- in cents, e.g., 7500 = $75
  commission_type TEXT NOT NULL CHECK (commission_type IN ('one-time', 'recurring')),
  recurring_months INTEGER, -- for recurring: 12, 24, or NULL for lifetime

  -- Affiliate network
  networks TEXT[] NOT NULL, -- e.g., ['ShareASale', 'Impact', 'FlexOffers']
  affiliate_link TEXT NOT NULL,
  cookie_duration_days INTEGER NOT NULL, -- e.g., 30

  -- Requirements
  min_mau INTEGER NOT NULL DEFAULT 0, -- minimum monthly active users required
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'moderate', 'hard', 'very-hard')),
  approval_time_days TEXT NOT NULL, -- e.g., "2-5" or "3-7"

  -- Trigger configuration (JSON)
  trigger_config JSONB NOT NULL, -- detection rules as JSON

  -- Deterministic trigger columns for fast filtering (O(1) array overlap, O(log n) range queries)
  trigger_keywords TEXT[] DEFAULT '{}', -- Normalized keywords for item name matching
  trigger_min_total_balance INTEGER, -- in cents
  trigger_min_checking_balance INTEGER, -- in cents
  trigger_min_savings_balance INTEGER, -- in cents
  trigger_min_monthly_surplus INTEGER, -- in cents
  trigger_min_monthly_expense INTEGER, -- in cents, for specific expense types
  trigger_target_categories TEXT[] DEFAULT '{}', -- Budget categories that indicate relevance
  trigger_item_type TEXT CHECK (trigger_item_type IN ('income', 'expense', 'any', NULL)), -- Filter by item type

  -- Display
  description TEXT NOT NULL, -- short description for UI
  message_template TEXT NOT NULL, -- e.g., "You have ${checkingBalance} in checking..."
  ui_priority INTEGER NOT NULL DEFAULT 100, -- lower = higher priority in UI
  enabled BOOLEAN NOT NULL DEFAULT true,

  -- Metadata
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- AFFILIATES INDEXES
-- ============================================================================

-- Basic indexes
CREATE INDEX idx_affiliates_category ON affiliates(category);
CREATE INDEX idx_affiliates_tier ON affiliates(tier);
CREATE INDEX idx_affiliates_enabled ON affiliates(enabled);
CREATE INDEX idx_affiliates_ui_priority ON affiliates(ui_priority);

-- Composite index for common queries
CREATE INDEX idx_affiliates_tier_enabled_priority ON affiliates(tier, enabled, ui_priority);

-- GIN indexes for fast array overlap queries (O(1) complexity)
CREATE INDEX idx_affiliates_trigger_keywords_gin ON affiliates USING GIN (trigger_keywords);
CREATE INDEX idx_affiliates_trigger_categories_gin ON affiliates USING GIN (trigger_target_categories);

-- B-tree indexes for balance threshold range queries (O(log n) complexity)
CREATE INDEX idx_affiliates_min_total_balance ON affiliates(trigger_min_total_balance)
  WHERE trigger_min_total_balance IS NOT NULL;
CREATE INDEX idx_affiliates_min_checking_balance ON affiliates(trigger_min_checking_balance)
  WHERE trigger_min_checking_balance IS NOT NULL;
CREATE INDEX idx_affiliates_min_savings_balance ON affiliates(trigger_min_savings_balance)
  WHERE trigger_min_savings_balance IS NOT NULL;
CREATE INDEX idx_affiliates_min_monthly_surplus ON affiliates(trigger_min_monthly_surplus)
  WHERE trigger_min_monthly_surplus IS NOT NULL;
CREATE INDEX idx_affiliates_min_monthly_expense ON affiliates(trigger_min_monthly_expense)
  WHERE trigger_min_monthly_expense IS NOT NULL;

-- ============================================================================
-- AFFILIATES COMMENTS
-- ============================================================================

COMMENT ON TABLE affiliates IS 'Affiliate program information for offer detection';
COMMENT ON COLUMN affiliates.affiliate_id IS 'Unique identifier for the affiliate program (e.g., hysa-cit-bank)';
COMMENT ON COLUMN affiliates.tier IS '0 = no MAU required, 1 = 5k MAU, 2 = 25k MAU, 3 = 50k+ MAU';
COMMENT ON COLUMN affiliates.commission_amount IS 'Commission in cents (e.g., 7500 = $75.00)';
COMMENT ON COLUMN affiliates.trigger_config IS 'JSON configuration for offer detection rules';
COMMENT ON COLUMN affiliates.message_template IS 'Message template with ${variable} placeholders';
COMMENT ON COLUMN affiliates.ui_priority IS 'Display priority (lower = shown first)';
COMMENT ON CONSTRAINT affiliates_category_check ON affiliates IS 'Allowed categories - specific categories enable better offer matching (max 2 per category)';
COMMENT ON COLUMN affiliates.trigger_keywords IS 'Array of normalized keywords to match against item names (case-insensitive, single spaces). Example: [''car payment'', ''auto loan'', ''vehicle loan'']';
COMMENT ON COLUMN affiliates.trigger_min_total_balance IS 'Minimum total account balance required to show this offer (in cents). Example: 100000 = $1,000';
COMMENT ON COLUMN affiliates.trigger_min_checking_balance IS 'Minimum checking account balance required (in cents). Example: 100000 = $1,000 for high-yield savings';
COMMENT ON COLUMN affiliates.trigger_min_savings_balance IS 'Minimum savings account balance required (in cents). Example: 500000 = $5,000 for CDs';
COMMENT ON COLUMN affiliates.trigger_min_monthly_surplus IS 'Minimum monthly budget surplus required (in cents). Example: 10000 = $100/month for investment apps';
COMMENT ON COLUMN affiliates.trigger_min_monthly_expense IS 'Minimum monthly expense in matching categories (in cents). Example: 5000 = $50/month in subscriptions for subscription management tools';
COMMENT ON COLUMN affiliates.trigger_target_categories IS 'Budget categories that indicate this offer is relevant. Example: [''Transportation'', ''Auto & Transport''] for auto refinancing';
COMMENT ON COLUMN affiliates.trigger_item_type IS 'Filter offers by item type: ''income'' (business banking), ''expense'' (refinancing), or ''any'' (general)';

-- ============================================================================
-- AFFILIATE ANALYTICS TABLE
-- ============================================================================

CREATE TABLE affiliate_analytics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  affiliate_id TEXT NOT NULL,

  -- Event tracking
  event_type TEXT NOT NULL CHECK (event_type IN (
    'offer_shown',     -- Offer displayed to user
    'offer_clicked',   -- User clicked affiliate link
    'offer_dismissed', -- User dismissed/ignored
    'conversion_reported'    -- Affiliate network reported conversion (manual entry)
  )),

  -- Context data (JSONB for flexibility)
  context JSONB NOT NULL DEFAULT '{}',
  -- Example structure:
  -- {
  --   "confidence": 0.98,
  --   "commission": 7500,
  --   "dataPoints": {"checkingBalance": 1549185},
  --   "position": 1,
  --   "viewDuration": 5.2,
  --   "experimentVariant": {"showConfidence": true, "messageTone": "urgent"},
  --   "dismissalReason": "not_interested"
  -- }

  -- Attribution
  session_id TEXT,
  correlation_id TEXT,

  -- Timestamps
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- AFFILIATE ANALYTICS INDEXES
-- ============================================================================

-- Core indexes for filtering
CREATE INDEX idx_affiliate_analytics_user_id ON affiliate_analytics(user_id);
CREATE INDEX idx_affiliate_analytics_affiliate_id ON affiliate_analytics(affiliate_id);
CREATE INDEX idx_affiliate_analytics_event_type ON affiliate_analytics(event_type);
CREATE INDEX idx_affiliate_analytics_created_at ON affiliate_analytics(created_at DESC);

-- Composite index for conversion funnel queries
CREATE INDEX idx_affiliate_analytics_funnel ON affiliate_analytics(affiliate_id, event_type, created_at DESC);

-- Session tracking
CREATE INDEX idx_affiliate_analytics_session ON affiliate_analytics(session_id, created_at);

-- ============================================================================
-- AFFILIATE ANALYTICS COMMENTS
-- ============================================================================

COMMENT ON TABLE affiliate_analytics IS 'Tracks all affiliate offer interactions for data-driven optimization';
COMMENT ON COLUMN affiliate_analytics.event_type IS 'Type of interaction: shown, clicked, dismissed, or conversion';
COMMENT ON COLUMN affiliate_analytics.context IS 'JSONB containing event metadata like confidence score, position, experiment variants';
COMMENT ON COLUMN affiliate_analytics.session_id IS 'Frontend session ID for tracking user journey';
COMMENT ON COLUMN affiliate_analytics.correlation_id IS 'Request correlation ID for backend tracing';

-- ============================================================================
-- ANALYTICS VIEWS
-- ============================================================================

-- View: Affiliate performance summary (last 30 days)
CREATE OR REPLACE VIEW v_affiliate_performance AS
WITH event_counts AS (
  SELECT
    affiliate_id,
    COUNT(*) FILTER (WHERE event_type = 'offer_shown') as shown_count,
    COUNT(*) FILTER (WHERE event_type = 'offer_clicked') as click_count,
    COUNT(*) FILTER (WHERE event_type = 'offer_dismissed') as dismiss_count,
    COUNT(*) FILTER (WHERE event_type = 'conversion_reported') as conversion_count,
    AVG((context->>'confidence')::float) FILTER (WHERE context->>'confidence' IS NOT NULL) as avg_confidence,
    AVG((context->>'position')::int) FILTER (WHERE context->>'position' IS NOT NULL) as avg_position,
    AVG((context->>'viewDuration')::float) FILTER (WHERE context->>'viewDuration' IS NOT NULL) as avg_view_duration
  FROM affiliate_analytics
  WHERE created_at > NOW() - INTERVAL '30 days'
  GROUP BY affiliate_id
)
SELECT
  a.affiliate_id,
  a.name,
  a.category,
  a.commission_amount,
  a.tier,
  COALESCE(ec.shown_count, 0) as impressions,
  COALESCE(ec.click_count, 0) as clicks,
  COALESCE(ec.dismiss_count, 0) as dismissals,
  COALESCE(ec.conversion_count, 0) as conversions,
  ROUND(
    (COALESCE(ec.click_count, 0)::float / NULLIF(ec.shown_count, 0) * 100)::numeric,
    2
  ) as ctr_percent,
  ROUND(
    (COALESCE(ec.conversion_count, 0)::float / NULLIF(ec.click_count, 0) * 100)::numeric,
    2
  ) as conversion_percent,
  ROUND(ec.avg_confidence::numeric, 2) as avg_confidence,
  ROUND(ec.avg_position::numeric, 1) as avg_position,
  ROUND(ec.avg_view_duration::numeric, 1) as avg_view_duration_seconds,
  (COALESCE(ec.conversion_count, 0) * a.commission_amount / 100.0)::numeric(10,2) as estimated_revenue
FROM affiliates a
LEFT JOIN event_counts ec ON ec.affiliate_id = a.affiliate_id
WHERE a.enabled = true
ORDER BY ec.click_count DESC NULLS LAST;

-- View: Daily offer trends
CREATE OR REPLACE VIEW v_affiliate_trends AS
SELECT
  DATE(created_at) as date,
  affiliate_id,
  event_type,
  COUNT(*) as event_count,
  AVG((context->>'confidence')::float) FILTER (WHERE context->>'confidence' IS NOT NULL) as avg_confidence
FROM affiliate_analytics
WHERE created_at > NOW() - INTERVAL '90 days'
GROUP BY DATE(created_at), affiliate_id, event_type
ORDER BY date DESC, event_count DESC;

-- View: User engagement segments
CREATE OR REPLACE VIEW v_user_engagement AS
WITH user_stats AS (
  SELECT
    user_id,
    COUNT(*) FILTER (WHERE event_type = 'offer_shown') as shown_count,
    COUNT(*) FILTER (WHERE event_type = 'offer_clicked') as click_count,
    COUNT(DISTINCT affiliate_id) as unique_offers_seen,
    MAX(created_at) as last_interaction
  FROM affiliate_analytics
  WHERE created_at > NOW() - INTERVAL '30 days'
  GROUP BY user_id
)
SELECT
  user_id,
  shown_count,
  click_count,
  unique_offers_seen,
  ROUND((click_count::float / NULLIF(shown_count, 0) * 100)::numeric, 2) as engagement_rate,
  CASE
    WHEN click_count::float / NULLIF(shown_count, 0) >= 0.5 THEN 'high'
    WHEN click_count::float / NULLIF(shown_count, 0) >= 0.1 THEN 'medium'
    ELSE 'low'
  END as engagement_segment,
  last_interaction
FROM user_stats;

-- ============================================================================
-- UTILITY FUNCTIONS
-- ============================================================================

-- Create text normalization function for keyword matching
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

COMMENT ON FUNCTION fn_normalize_text IS 'Normalize text for case-insensitive matching. Converts to lowercase, trims whitespace, and replaces multiple spaces with single space. Used for keyword matching in deterministic offer detection.';

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- Trigger to update updated_at (uses fn_trigger_update_updated_at from 001_shared.sql)
CREATE TRIGGER fn_trigger_update_affiliates_updated_at
  BEFORE UPDATE ON affiliates
  FOR EACH ROW
  EXECUTE FUNCTION fn_trigger_update_updated_at();
