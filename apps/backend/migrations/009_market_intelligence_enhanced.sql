-- Migration: 009_market_intelligence_enhanced.sql
-- Description: Enhancements for Market Intelligence feature including brand mentions, deduplication, and collection tracking
-- Date: 2025-09-29

BEGIN;

-- ============================================================================
-- BRAND MENTIONS TABLE - Track direct brand mentions separately
-- ============================================================================

CREATE TABLE IF NOT EXISTS brand_mentions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  intelligence_id UUID REFERENCES market_intelligence(id) ON DELETE CASCADE,
  mention_type VARCHAR(50) CHECK (mention_type IN ('direct', 'comparison', 'question', 'recommendation')),
  sentiment INTEGER CHECK (sentiment >= 1 AND sentiment <= 5),
  urgency VARCHAR(20) CHECK (urgency IN ('low', 'medium', 'high', 'urgent')),
  requires_response BOOLEAN DEFAULT false,
  response_drafted TEXT,
  response_posted BOOLEAN DEFAULT false,
  response_posted_at TIMESTAMPTZ,
  response_posted_by VARCHAR(255), -- admin email who responded
  response_url VARCHAR(500),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for brand mentions
CREATE INDEX idx_brand_mentions_intelligence ON brand_mentions(intelligence_id);
CREATE INDEX idx_brand_mentions_urgency ON brand_mentions(urgency);
CREATE INDEX idx_brand_mentions_requires_response ON brand_mentions(requires_response, response_posted);
CREATE INDEX idx_brand_mentions_created ON brand_mentions(created_at);

-- ============================================================================
-- COLLECTION TRACKING - Track collection runs and deduplication
-- ============================================================================

CREATE TABLE IF NOT EXISTS collection_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_type VARCHAR(50) CHECK (run_type IN ('scheduled', 'manual', 'test')),
  status VARCHAR(50) CHECK (status IN ('running', 'completed', 'failed', 'partial')),
  started_at TIMESTAMPTZ DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  items_collected INTEGER DEFAULT 0,
  items_processed INTEGER DEFAULT 0,
  items_failed INTEGER DEFAULT 0,
  error_log JSONB DEFAULT '[]',
  metadata JSONB DEFAULT '{}',
  triggered_by VARCHAR(255) -- service account email or admin email
);

-- Indexes for collection runs
CREATE INDEX idx_collection_runs_status ON collection_runs(status);
CREATE INDEX idx_collection_runs_started ON collection_runs(started_at);
CREATE INDEX idx_collection_runs_type ON collection_runs(run_type);

-- ============================================================================
-- CONTENT DEDUPLICATION - Prevent duplicate content
-- ============================================================================

CREATE TABLE IF NOT EXISTS content_hashes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  content_hash VARCHAR(64) NOT NULL, -- SHA256 hash of content
  intelligence_id UUID REFERENCES market_intelligence(id) ON DELETE CASCADE,
  source_type VARCHAR(50),
  source_identifier VARCHAR(500),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Unique constraint to prevent duplicates
CREATE UNIQUE INDEX idx_content_hashes_unique ON content_hashes(content_hash);
CREATE INDEX idx_content_hashes_intelligence ON content_hashes(intelligence_id);
CREATE INDEX idx_content_hashes_source ON content_hashes(source_type, source_identifier);

-- ============================================================================
-- ENGAGEMENT OPPORTUNITIES - Track opportunities to engage with users
-- ============================================================================

CREATE TABLE IF NOT EXISTS engagement_opportunities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  intelligence_id UUID REFERENCES market_intelligence(id) ON DELETE CASCADE,
  opportunity_type VARCHAR(50) CHECK (opportunity_type IN ('question', 'problem', 'comparison', 'migration')),
  priority INTEGER CHECK (priority >= 1 AND priority <= 10),
  context TEXT,
  suggested_response TEXT,
  engaged BOOLEAN DEFAULT false,
  engaged_at TIMESTAMPTZ,
  engaged_by VARCHAR(255),
  engagement_notes TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Indexes for engagement opportunities
CREATE INDEX idx_engagement_opportunities_intelligence ON engagement_opportunities(intelligence_id);
CREATE INDEX idx_engagement_opportunities_priority ON engagement_opportunities(priority DESC);
CREATE INDEX idx_engagement_opportunities_engaged ON engagement_opportunities(engaged);
CREATE INDEX idx_engagement_opportunities_type ON engagement_opportunities(opportunity_type);

-- ============================================================================
-- ADDITIONAL COLUMNS FOR EXISTING TABLES
-- ============================================================================

-- Add columns to market_intelligence if they don't exist
DO $$
BEGIN
  -- Add classification columns
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'market_intelligence'
                AND column_name = 'is_brand_mention') THEN
    ALTER TABLE market_intelligence
    ADD COLUMN is_brand_mention BOOLEAN DEFAULT false;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'market_intelligence'
                AND column_name = 'is_competitor_mention') THEN
    ALTER TABLE market_intelligence
    ADD COLUMN is_competitor_mention BOOLEAN DEFAULT false;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'market_intelligence'
                AND column_name = 'requires_review') THEN
    ALTER TABLE market_intelligence
    ADD COLUMN requires_review BOOLEAN DEFAULT false;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'market_intelligence'
                AND column_name = 'reviewed_at') THEN
    ALTER TABLE market_intelligence
    ADD COLUMN reviewed_at TIMESTAMPTZ;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'market_intelligence'
                AND column_name = 'reviewed_by') THEN
    ALTER TABLE market_intelligence
    ADD COLUMN reviewed_by VARCHAR(255);
  END IF;

  -- Add collection tracking
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'market_intelligence'
                AND column_name = 'collection_run_id') THEN
    ALTER TABLE market_intelligence
    ADD COLUMN collection_run_id UUID REFERENCES collection_runs(id);
  END IF;

  -- Add processing error tracking
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'market_intelligence'
                AND column_name = 'processing_error') THEN
    ALTER TABLE market_intelligence
    ADD COLUMN processing_error TEXT;
  END IF;
END
$$;

-- Create indexes for new columns
CREATE INDEX IF NOT EXISTS idx_market_intelligence_brand_mention ON market_intelligence(is_brand_mention) WHERE is_brand_mention = true;
CREATE INDEX IF NOT EXISTS idx_market_intelligence_competitor ON market_intelligence(is_competitor_mention) WHERE is_competitor_mention = true;
CREATE INDEX IF NOT EXISTS idx_market_intelligence_review ON market_intelligence(requires_review) WHERE requires_review = true;
CREATE INDEX IF NOT EXISTS idx_market_intelligence_collection_run ON market_intelligence(collection_run_id);

-- ============================================================================
-- DEFAULT INTELLIGENCE SOURCES - Pre-populate common sources
-- ============================================================================

INSERT INTO intelligence_sources (source_type, source_identifier, source_name, category, is_active, metadata)
VALUES
  -- Reddit sources
  ('reddit', 'r/personalfinance', 'Personal Finance Subreddit', 'budgeting', true,
   '{"subscribers": 15000000, "focus": "general_finance"}'::jsonb),

  ('reddit', 'r/budgeting', 'Budgeting Subreddit', 'budgeting', true,
   '{"subscribers": 50000, "focus": "budgeting_specific"}'::jsonb),

  ('reddit', 'r/povertyfinance', 'Poverty Finance Subreddit', 'budgeting', true,
   '{"subscribers": 1000000, "focus": "low_income"}'::jsonb),

  ('reddit', 'r/ynab', 'YNAB Subreddit', 'competitor', true,
   '{"subscribers": 200000, "focus": "ynab_users"}'::jsonb),

  ('reddit', 'r/mintuit', 'Mint Subreddit', 'competitor', true,
   '{"subscribers": 10000, "focus": "mint_users", "note": "Mint shut down March 2024"}'::jsonb),

  -- YouTube channels (examples - actual channel IDs would be needed)
  ('youtube', 'UC8p1vCr7R5fvjs', 'The Financial Diet', 'budgeting', true,
   '{"subscribers": 900000, "focus": "millennial_finance"}'::jsonb),

  ('youtube', 'UC2t9zVXlRV7ycV', 'Two Cents', 'budgeting', true,
   '{"subscribers": 500000, "focus": "personal_finance_education"}'::jsonb)
ON CONFLICT (source_type, source_identifier) DO NOTHING;

-- ============================================================================
-- HELPER FUNCTIONS
-- ============================================================================

-- Function to check for duplicate content
CREATE OR REPLACE FUNCTION is_duplicate_content(
  p_content_hash VARCHAR(64)
)
RETURNS BOOLEAN
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM content_hashes WHERE content_hash = p_content_hash
  );
END;
$$;

-- Function to calculate engagement priority
CREATE OR REPLACE FUNCTION calculate_engagement_priority(
  p_opportunity_type VARCHAR(50),
  p_sentiment INTEGER,
  p_is_brand_mention BOOLEAN
)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_priority INTEGER := 5;
BEGIN
  -- Base priority by type
  CASE p_opportunity_type
    WHEN 'question' THEN v_priority := 7;
    WHEN 'problem' THEN v_priority := 8;
    WHEN 'comparison' THEN v_priority := 6;
    WHEN 'migration' THEN v_priority := 9;
    ELSE v_priority := 5;
  END CASE;

  -- Adjust for sentiment (lower sentiment = higher priority)
  IF p_sentiment IS NOT NULL THEN
    v_priority := v_priority + (6 - p_sentiment);
  END IF;

  -- Boost if brand mention
  IF p_is_brand_mention THEN
    v_priority := LEAST(v_priority + 2, 10);
  END IF;

  RETURN v_priority;
END;
$$;

-- Function to get unreviewed brand mentions
CREATE OR REPLACE FUNCTION get_urgent_brand_mentions()
RETURNS TABLE(
  id UUID,
  title TEXT,
  url VARCHAR(500),
  sentiment INTEGER,
  urgency VARCHAR(20),
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  SELECT
    mi.id,
    mi.title,
    mi.url,
    bm.sentiment,
    bm.urgency,
    bm.created_at
  FROM brand_mentions bm
  JOIN market_intelligence mi ON bm.intelligence_id = mi.id
  WHERE bm.requires_response = true
    AND bm.response_posted = false
  ORDER BY
    CASE bm.urgency
      WHEN 'urgent' THEN 1
      WHEN 'high' THEN 2
      WHEN 'medium' THEN 3
      WHEN 'low' THEN 4
    END,
    bm.created_at DESC;
END;
$$;

-- ============================================================================
-- VIEWS FOR ANALYTICS
-- ============================================================================

-- View for collection statistics
CREATE OR REPLACE VIEW collection_statistics AS
SELECT
  DATE(started_at) as collection_date,
  COUNT(*) as total_runs,
  SUM(items_collected) as total_collected,
  SUM(items_processed) as total_processed,
  SUM(items_failed) as total_failed,
  AVG(EXTRACT(EPOCH FROM (completed_at - started_at))) as avg_duration_seconds,
  SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as successful_runs,
  SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed_runs
FROM collection_runs
GROUP BY DATE(started_at)
ORDER BY collection_date DESC;

-- View for brand mention dashboard
CREATE OR REPLACE VIEW brand_mention_dashboard AS
SELECT
  bm.*,
  mi.title,
  mi.url,
  mi.author,
  mi.published_date,
  mi.raw_content,
  src.source_name,
  src.source_type
FROM brand_mentions bm
JOIN market_intelligence mi ON bm.intelligence_id = mi.id
LEFT JOIN intelligence_sources src ON mi.source_id = src.id
ORDER BY bm.created_at DESC;

-- View for engagement opportunities dashboard
CREATE OR REPLACE VIEW engagement_dashboard AS
SELECT
  eo.*,
  mi.title,
  mi.url,
  mi.author,
  mi.published_date,
  src.source_name,
  src.source_type,
  calculate_engagement_priority(
    eo.opportunity_type,
    mi.ai_sentiment,
    mi.is_brand_mention
  ) as calculated_priority
FROM engagement_opportunities eo
JOIN market_intelligence mi ON eo.intelligence_id = mi.id
LEFT JOIN intelligence_sources src ON mi.source_id = src.id
WHERE eo.engaged = false
ORDER BY calculated_priority DESC, eo.created_at DESC;

-- ============================================================================
-- TRIGGERS
-- ============================================================================

-- Trigger to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_market_intelligence_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_brand_mentions_updated_at
  BEFORE UPDATE ON brand_mentions
  FOR EACH ROW
  EXECUTE FUNCTION update_market_intelligence_updated_at();

COMMIT;

-- ============================================================================
-- Migration Summary
-- ============================================================================
-- This migration adds:
-- 1. brand_mentions table - Track direct EB App mentions
-- 2. collection_runs table - Track collection job history
-- 3. content_hashes table - Prevent duplicate content
-- 4. engagement_opportunities table - Track user engagement opportunities
-- 5. Additional columns to market_intelligence for classification
-- 6. Default intelligence sources for Reddit and YouTube
-- 7. Helper functions for duplicate checking and priority calculation
-- 8. Analytics views for dashboards