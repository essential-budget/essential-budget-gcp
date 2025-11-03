-- Migration: Create affiliate_analytics table for tracking opportunity performance
-- Purpose: Enable data-driven optimization of affiliate recommendations
-- Date: 2025-11-02

-- ====================================================================
-- AFFILIATE ANALYTICS TABLE
-- ====================================================================

CREATE TABLE IF NOT EXISTS affiliate_analytics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  affiliate_id TEXT NOT NULL,

  -- Event tracking
  event_type TEXT NOT NULL CHECK (event_type IN (
    'opportunity_shown',     -- Opportunity displayed to user
    'opportunity_clicked',   -- User clicked affiliate link
    'opportunity_dismissed', -- User dismissed/ignored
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

-- ====================================================================
-- INDEXES FOR ANALYTICS QUERIES
-- ====================================================================

-- Core indexes for filtering
CREATE INDEX idx_affiliate_analytics_user_id ON affiliate_analytics(user_id);
CREATE INDEX idx_affiliate_analytics_affiliate_id ON affiliate_analytics(affiliate_id);
CREATE INDEX idx_affiliate_analytics_event_type ON affiliate_analytics(event_type);
CREATE INDEX idx_affiliate_analytics_created_at ON affiliate_analytics(created_at DESC);

-- Composite index for conversion funnel queries
CREATE INDEX idx_affiliate_analytics_funnel ON affiliate_analytics(affiliate_id, event_type, created_at DESC);

-- Session tracking
CREATE INDEX idx_affiliate_analytics_session ON affiliate_analytics(session_id, created_at);

-- ====================================================================
-- ANALYTICS VIEWS
-- ====================================================================

-- View: Affiliate performance summary (last 30 days)
CREATE OR REPLACE VIEW v_affiliate_performance AS
WITH event_counts AS (
  SELECT
    affiliate_id,
    COUNT(*) FILTER (WHERE event_type = 'opportunity_shown') as shown_count,
    COUNT(*) FILTER (WHERE event_type = 'opportunity_clicked') as click_count,
    COUNT(*) FILTER (WHERE event_type = 'opportunity_dismissed') as dismiss_count,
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

-- View: Daily opportunity trends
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
    COUNT(*) FILTER (WHERE event_type = 'opportunity_shown') as shown_count,
    COUNT(*) FILTER (WHERE event_type = 'opportunity_clicked') as click_count,
    COUNT(DISTINCT affiliate_id) as unique_opportunities_seen,
    MAX(created_at) as last_interaction
  FROM affiliate_analytics
  WHERE created_at > NOW() - INTERVAL '30 days'
  GROUP BY user_id
)
SELECT
  user_id,
  shown_count,
  click_count,
  unique_opportunities_seen,
  ROUND((click_count::float / NULLIF(shown_count, 0) * 100)::numeric, 2) as engagement_rate,
  CASE
    WHEN click_count::float / NULLIF(shown_count, 0) >= 0.5 THEN 'high'
    WHEN click_count::float / NULLIF(shown_count, 0) >= 0.1 THEN 'medium'
    ELSE 'low'
  END as engagement_segment,
  last_interaction
FROM user_stats;

-- ====================================================================
-- COMMENTS
-- ====================================================================

COMMENT ON TABLE affiliate_analytics IS 'Tracks all affiliate opportunity interactions for data-driven optimization';
COMMENT ON COLUMN affiliate_analytics.event_type IS 'Type of interaction: shown, clicked, dismissed, or conversion';
COMMENT ON COLUMN affiliate_analytics.context IS 'JSONB containing event metadata like confidence score, position, experiment variants';
COMMENT ON COLUMN affiliate_analytics.session_id IS 'Frontend session ID for tracking user journey';
COMMENT ON COLUMN affiliate_analytics.correlation_id IS 'Request correlation ID for backend tracing';
