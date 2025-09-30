-- Market Intelligence Tables Migration
-- Phase 1 & 2: Core Infrastructure

-- Create enum types
CREATE TYPE source_type AS ENUM ('youtube', 'blog', 'reddit', 'twitter', 'other');
CREATE TYPE processing_status AS ENUM ('pending', 'processing', 'completed', 'failed');
CREATE TYPE mention_status AS ENUM ('pending', 'relevant', 'irrelevant', 'spam');
CREATE TYPE collection_status AS ENUM ('pending', 'in_progress', 'completed', 'failed');

-- Market Intelligence Sources table
CREATE TABLE IF NOT EXISTS market_intelligence_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_type source_type NOT NULL,
    source_identifier VARCHAR(500) NOT NULL,
    source_name VARCHAR(255) NOT NULL,
    category VARCHAR(100),
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(source_type, source_identifier)
);

-- Market Intelligence Raw Content table
CREATE TABLE IF NOT EXISTS market_intelligence_raw_content (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id UUID REFERENCES market_intelligence_sources(id) ON DELETE CASCADE,
    content_url VARCHAR(2048),
    title TEXT,
    content TEXT NOT NULL,
    author VARCHAR(255),
    published_at TIMESTAMP WITH TIME ZONE,
    raw_metadata JSONB,
    collected_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    processing_status processing_status DEFAULT 'pending',
    processed_at TIMESTAMP WITH TIME ZONE,
    error_message TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Market Intelligence Processed Data table
CREATE TABLE IF NOT EXISTS market_intelligence_processed (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    raw_content_id UUID REFERENCES market_intelligence_raw_content(id) ON DELETE CASCADE,

    -- Extracted insights
    key_points TEXT[],
    sentiment VARCHAR(20),
    topics TEXT[],
    entities JSONB,

    -- Competitor analysis
    competitor_mentions JSONB,
    feature_requests TEXT[],
    pain_points TEXT[],

    -- Market signals
    market_trends TEXT[],
    opportunities TEXT[],
    threats TEXT[],

    -- Metadata
    confidence_score DECIMAL(3,2),
    processing_model VARCHAR(100),
    processing_duration_ms INTEGER,

    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Market Intelligence Brand Mentions table
CREATE TABLE IF NOT EXISTS market_intelligence_brand_mentions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    processed_id UUID REFERENCES market_intelligence_processed(id) ON DELETE CASCADE,
    brand_name VARCHAR(255) NOT NULL,
    mention_context TEXT,
    sentiment VARCHAR(20),
    is_competitor BOOLEAN DEFAULT false,
    relevance_score DECIMAL(3,2),
    review_status mention_status DEFAULT 'pending',
    reviewed_by VARCHAR(255),
    reviewed_at TIMESTAMP WITH TIME ZONE,
    notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Market Intelligence Keywords table
CREATE TABLE IF NOT EXISTS market_intelligence_keywords (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    keyword VARCHAR(255) NOT NULL UNIQUE,
    category VARCHAR(100),
    is_tracked BOOLEAN DEFAULT true,
    priority INTEGER DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Market Intelligence Keyword Matches table
CREATE TABLE IF NOT EXISTS market_intelligence_keyword_matches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    keyword_id UUID REFERENCES market_intelligence_keywords(id) ON DELETE CASCADE,
    processed_id UUID REFERENCES market_intelligence_processed(id) ON DELETE CASCADE,
    match_count INTEGER DEFAULT 1,
    contexts TEXT[],
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(keyword_id, processed_id)
);

-- Market Intelligence Weekly Summaries table
CREATE TABLE IF NOT EXISTS market_intelligence_weekly_summaries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    week_start DATE NOT NULL UNIQUE,
    week_end DATE NOT NULL,

    -- Summary content
    executive_summary TEXT,
    key_insights TEXT[],
    top_competitors JSONB,
    trending_topics JSONB,
    action_items TEXT[],

    -- Metrics
    total_content_analyzed INTEGER DEFAULT 0,
    total_mentions INTEGER DEFAULT 0,
    sentiment_breakdown JSONB,

    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Collection Jobs table for tracking scheduled collections
CREATE TABLE IF NOT EXISTS market_intelligence_collection_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id UUID REFERENCES market_intelligence_sources(id) ON DELETE CASCADE,
    status collection_status DEFAULT 'pending',
    started_at TIMESTAMP WITH TIME ZONE,
    completed_at TIMESTAMP WITH TIME ZONE,
    items_collected INTEGER DEFAULT 0,
    error_message TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- Create indexes for better query performance
CREATE INDEX idx_raw_content_source_id ON market_intelligence_raw_content(source_id);
CREATE INDEX idx_raw_content_processing_status ON market_intelligence_raw_content(processing_status);
CREATE INDEX idx_raw_content_collected_at ON market_intelligence_raw_content(collected_at);
CREATE INDEX idx_processed_raw_id ON market_intelligence_processed(raw_content_id);
CREATE INDEX idx_brand_mentions_processed_id ON market_intelligence_brand_mentions(processed_id);
CREATE INDEX idx_brand_mentions_brand ON market_intelligence_brand_mentions(brand_name);
CREATE INDEX idx_brand_mentions_status ON market_intelligence_brand_mentions(review_status);
CREATE INDEX idx_keyword_matches_keyword ON market_intelligence_keyword_matches(keyword_id);
CREATE INDEX idx_keyword_matches_processed ON market_intelligence_keyword_matches(processed_id);
CREATE INDEX idx_collection_jobs_source ON market_intelligence_collection_jobs(source_id);
CREATE INDEX idx_collection_jobs_status ON market_intelligence_collection_jobs(status);

-- Add some initial test data for keywords
INSERT INTO market_intelligence_keywords (keyword, category, priority) VALUES
    ('budget tracker', 'product', 10),
    ('expense tracking', 'feature', 8),
    ('financial planning', 'market', 7),
    ('mint alternative', 'competitor', 9),
    ('ynab', 'competitor', 9),
    ('personal finance app', 'market', 8)
ON CONFLICT (keyword) DO NOTHING;