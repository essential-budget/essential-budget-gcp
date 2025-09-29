-- Migration: Add Admin Features Tables
-- Description: Creates tables for feedback, market intelligence, and admin audit logging
-- Date: 2025-09-28

-- ============================================================================
-- FEEDBACK TABLE
-- ============================================================================

CREATE TABLE IF NOT EXISTS feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  raw_text TEXT NOT NULL,
  ai_title VARCHAR(255),
  ai_type VARCHAR(50) CHECK (ai_type IN ('bug', 'feature', 'general', 'complaint', 'praise')),
  ai_sentiment INTEGER CHECK (ai_sentiment >= 1 AND ai_sentiment <= 5),
  ai_features TEXT[], -- array of referenced features
  created_at TIMESTAMPTZ DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  resolved_by VARCHAR(255), -- admin email who resolved it
  resolution_notes TEXT
);

-- Indexes for feedback table
CREATE INDEX idx_feedback_user_id ON feedback(user_id);
CREATE INDEX idx_feedback_sentiment ON feedback(ai_sentiment);
CREATE INDEX idx_feedback_type ON feedback(ai_type);
CREATE INDEX idx_feedback_created_at ON feedback(created_at);
CREATE INDEX idx_feedback_processed ON feedback(processed_at);
CREATE INDEX idx_feedback_resolved ON feedback(resolved_at);

-- ============================================================================
-- MARKET INTELLIGENCE TABLES
-- ============================================================================

-- Intelligence sources table
CREATE TABLE IF NOT EXISTS intelligence_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type VARCHAR(50) NOT NULL CHECK (source_type IN ('youtube', 'blog', 'reddit', 'twitter', 'other')),
  source_identifier VARCHAR(255) NOT NULL, -- channel_id, subreddit, url, etc.
  source_name VARCHAR(255),
  category VARCHAR(100) DEFAULT 'budgeting',
  is_active BOOLEAN DEFAULT true,
  last_scraped TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  metadata JSONB DEFAULT '{}' -- additional source-specific data
);

-- Unique constraint on source type and identifier
CREATE UNIQUE INDEX idx_intelligence_sources_unique ON intelligence_sources(source_type, source_identifier);
CREATE INDEX idx_intelligence_sources_active ON intelligence_sources(is_active);
CREATE INDEX idx_intelligence_sources_category ON intelligence_sources(category);

-- Collected market intelligence content
CREATE TABLE IF NOT EXISTS market_intelligence (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id UUID REFERENCES intelligence_sources(id) ON DELETE CASCADE,
  content_type VARCHAR(50), -- video_transcript, article, comment, post, etc.
  title TEXT,
  raw_content TEXT,
  url VARCHAR(500),
  author VARCHAR(255),
  published_date TIMESTAMPTZ,
  collected_at TIMESTAMPTZ DEFAULT NOW(),
  ai_processed BOOLEAN DEFAULT false,
  ai_summary TEXT,
  ai_pain_points TEXT[], -- extracted pain points
  ai_feature_requests TEXT[], -- extracted feature requests
  ai_competitor_mentions JSONB DEFAULT '{}', -- {app_name: mention_context}
  ai_sentiment INTEGER CHECK (ai_sentiment >= 1 AND ai_sentiment <= 5),
  metadata JSONB DEFAULT '{}' -- view count, likes, engagement metrics, etc.
);

-- Indexes for market intelligence
CREATE INDEX idx_market_intelligence_source ON market_intelligence(source_id);
CREATE INDEX idx_market_intelligence_processed ON market_intelligence(ai_processed);
CREATE INDEX idx_market_intelligence_collected ON market_intelligence(collected_at);
CREATE INDEX idx_market_intelligence_published ON market_intelligence(published_date);
CREATE INDEX idx_market_intelligence_sentiment ON market_intelligence(ai_sentiment);

-- Weekly intelligence summaries
CREATE TABLE IF NOT EXISTS intelligence_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  week_start DATE NOT NULL,
  week_end DATE NOT NULL,
  total_content_analyzed INTEGER DEFAULT 0,
  top_pain_points JSONB DEFAULT '[]', -- [{point: text, frequency: number, sources: []}]
  top_feature_requests JSONB DEFAULT '[]',
  competitor_analysis JSONB DEFAULT '{}',
  emerging_trends TEXT[],
  ai_recommendations TEXT,
  generated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Unique constraint on week
CREATE UNIQUE INDEX idx_intelligence_summaries_week ON intelligence_summaries(week_start);
CREATE INDEX idx_intelligence_summaries_generated ON intelligence_summaries(generated_at);

-- ============================================================================
-- ADMIN AUDIT LOG
-- ============================================================================

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_email VARCHAR(255) NOT NULL,
  action VARCHAR(100) NOT NULL,
  target_type VARCHAR(50), -- user, budget, feedback, etc.
  target_id UUID,
  metadata JSONB DEFAULT '{}',
  ip_address VARCHAR(45),
  user_agent TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for audit log
CREATE INDEX idx_audit_log_admin ON admin_audit_log(admin_email);
CREATE INDEX idx_audit_log_action ON admin_audit_log(action);
CREATE INDEX idx_audit_log_target ON admin_audit_log(target_type, target_id);
CREATE INDEX idx_audit_log_created ON admin_audit_log(created_at);

-- ============================================================================
-- HELPER FUNCTIONS
-- ============================================================================

-- Function to log admin actions
CREATE OR REPLACE FUNCTION log_admin_action(
  p_admin_email VARCHAR,
  p_action VARCHAR,
  p_target_type VARCHAR DEFAULT NULL,
  p_target_id UUID DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'
)
RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
  v_log_id UUID;
BEGIN
  INSERT INTO admin_audit_log (admin_email, action, target_type, target_id, metadata)
  VALUES (p_admin_email, p_action, p_target_type, p_target_id, p_metadata)
  RETURNING id INTO v_log_id;

  RETURN v_log_id;
END;
$$;

-- Function to get weekly intelligence summary
CREATE OR REPLACE FUNCTION generate_weekly_intelligence_summary(
  p_week_start DATE
)
RETURNS UUID
LANGUAGE plpgsql
AS $$
DECLARE
  v_summary_id UUID;
  v_week_end DATE;
  v_total_content INTEGER;
  v_top_pain_points JSONB;
  v_top_features JSONB;
BEGIN
  v_week_end := p_week_start + INTERVAL '6 days';

  -- Count total content analyzed
  SELECT COUNT(*)
  INTO v_total_content
  FROM market_intelligence
  WHERE collected_at >= p_week_start
    AND collected_at <= v_week_end
    AND ai_processed = true;

  -- Get top pain points
  WITH pain_point_counts AS (
    SELECT
      unnest(ai_pain_points) AS pain_point,
      COUNT(*) AS frequency,
      array_agg(DISTINCT source_id) AS sources
    FROM market_intelligence
    WHERE collected_at >= p_week_start
      AND collected_at <= v_week_end
      AND ai_processed = true
    GROUP BY pain_point
    ORDER BY frequency DESC
    LIMIT 10
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'point', pain_point,
      'frequency', frequency,
      'sources', sources
    )
  )
  INTO v_top_pain_points
  FROM pain_point_counts;

  -- Get top feature requests
  WITH feature_counts AS (
    SELECT
      unnest(ai_feature_requests) AS feature,
      COUNT(*) AS frequency,
      array_agg(DISTINCT source_id) AS sources
    FROM market_intelligence
    WHERE collected_at >= p_week_start
      AND collected_at <= v_week_end
      AND ai_processed = true
    GROUP BY feature
    ORDER BY frequency DESC
    LIMIT 10
  )
  SELECT jsonb_agg(
    jsonb_build_object(
      'feature', feature,
      'frequency', frequency,
      'sources', sources
    )
  )
  INTO v_top_features
  FROM feature_counts;

  -- Insert or update summary
  INSERT INTO intelligence_summaries (
    week_start,
    week_end,
    total_content_analyzed,
    top_pain_points,
    top_feature_requests
  ) VALUES (
    p_week_start,
    v_week_end,
    v_total_content,
    COALESCE(v_top_pain_points, '[]'::jsonb),
    COALESCE(v_top_features, '[]'::jsonb)
  )
  ON CONFLICT (week_start)
  DO UPDATE SET
    total_content_analyzed = EXCLUDED.total_content_analyzed,
    top_pain_points = EXCLUDED.top_pain_points,
    top_feature_requests = EXCLUDED.top_feature_requests,
    generated_at = NOW()
  RETURNING id INTO v_summary_id;

  RETURN v_summary_id;
END;
$$;

-- ============================================================================
-- SEED DATA (Optional - for testing)
-- ============================================================================

-- Add sample intelligence sources (commented out by default)
/*
INSERT INTO intelligence_sources (source_type, source_identifier, source_name, category)
VALUES
  ('youtube', 'UC_channel_id_1', 'Budget Boss', 'budgeting'),
  ('reddit', 'r/personalfinance', 'Personal Finance Reddit', 'personal-finance'),
  ('blog', 'budgetnerd.com', 'Budget Nerd Blog', 'budgeting')
ON CONFLICT DO NOTHING;
*/

-- ============================================================================
-- GRANTS (if using specific database roles)
-- ============================================================================

-- Grant permissions to backend service role
-- GRANT ALL ON feedback TO service_role;
-- GRANT ALL ON intelligence_sources TO service_role;
-- GRANT ALL ON market_intelligence TO service_role;
-- GRANT ALL ON intelligence_summaries TO service_role;
-- GRANT ALL ON admin_audit_log TO service_role;