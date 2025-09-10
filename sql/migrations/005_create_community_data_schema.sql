-- Create community data tables for anonymous price sharing and analysis
-- No user_id references to ensure privacy

-- Anonymous price data
CREATE TABLE IF NOT EXISTS community_prices (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  
  -- Product data (normalized and anonymized)
  product_normalized VARCHAR(255) NOT NULL,
  brand VARCHAR(100),
  category VARCHAR(50),
  
  -- Price data
  price DECIMAL(10,2) NOT NULL,
  unit_price DECIMAL(10,4),
  quantity DECIMAL(10,3),
  unit_type VARCHAR(20),
  
  -- Location (generalized based on privacy settings)
  state VARCHAR(2),
  city VARCHAR(100),           -- Only if user allows
  zip_prefix VARCHAR(3),        -- First 3 digits only
  
  -- Store (normalized)
  merchant_normalized VARCHAR(255),
  merchant_category VARCHAR(50),
  
  -- Temporal (rounded for privacy)
  scanned_date DATE NOT NULL,  -- Rounded to week for privacy
  scanned_week DATE, -- Will be calculated in application for privacy
  
  -- Metadata
  confidence_score DECIMAL(3,2),
  data_quality_score DECIMAL(3,2),
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  
  CONSTRAINT unique_price_point UNIQUE (
    product_normalized, merchant_normalized, 
    state, city, scanned_week
  ),
  CONSTRAINT check_price_positive CHECK (price > 0),
  CONSTRAINT check_scores CHECK (
    confidence_score >= 0 AND confidence_score <= 1 AND
    data_quality_score >= 0 AND data_quality_score <= 1
  )
);

-- Trending products (what's popular in the community)
CREATE TABLE IF NOT EXISTS trending_products (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  
  product_normalized VARCHAR(255) NOT NULL,
  category VARCHAR(50),
  
  -- Trend metrics
  purchase_count INTEGER DEFAULT 0,
  unique_users INTEGER DEFAULT 0, -- Approximate count for privacy
  growth_rate DECIMAL(5,2), -- Week-over-week growth percentage
  
  -- Location
  state VARCHAR(2),
  city VARCHAR(100),
  
  -- Time period
  trend_week DATE NOT NULL,
  
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  
  CONSTRAINT unique_trending_product 
    UNIQUE(product_normalized, state, city, trend_week)
);

-- Note: Price alerts removed from community schema
-- Price alerts should be stored in Firestore with user data
-- This maintains the anonymous nature of the community database

-- Indexes for community data
CREATE INDEX IF NOT EXISTS idx_community_prices_product 
  ON community_prices(product_normalized, scanned_week DESC);

CREATE INDEX IF NOT EXISTS idx_community_prices_location 
  ON community_prices(state, city, product_normalized)
  WHERE city IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_community_prices_merchant 
  ON community_prices(merchant_normalized, product_normalized);

CREATE INDEX IF NOT EXISTS idx_community_prices_quality 
  ON community_prices(product_normalized, data_quality_score DESC)
  WHERE data_quality_score > 0.7;

-- Indexes for trending products
CREATE INDEX IF NOT EXISTS idx_trending_products_week 
  ON trending_products(trend_week DESC, growth_rate DESC);

CREATE INDEX IF NOT EXISTS idx_trending_products_location 
  ON trending_products(state, city, trend_week DESC);

-- Price alert indexes removed (table moved to Firestore)