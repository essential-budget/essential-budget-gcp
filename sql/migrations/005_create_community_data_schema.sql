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
  scanned_week DATE GENERATED ALWAYS AS (date_trunc('week', scanned_date)::DATE) STORED,
  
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
) PARTITION BY RANGE (scanned_date);

-- Create partitions for community prices
CREATE TABLE IF NOT EXISTS community_prices_2024 PARTITION OF community_prices 
  FOR VALUES FROM ('2024-01-01') TO ('2025-01-01');
CREATE TABLE IF NOT EXISTS community_prices_2025 PARTITION OF community_prices 
  FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
CREATE TABLE IF NOT EXISTS community_prices_2026 PARTITION OF community_prices 
  FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');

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

-- Price alerts configuration
CREATE TABLE IF NOT EXISTS price_alerts (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL,
  
  -- Alert configuration
  product_normalized VARCHAR(255),
  brand VARCHAR(100),
  category VARCHAR(50),
  
  -- Alert conditions
  alert_type VARCHAR(50), -- 'price_drop', 'threshold', 'availability'
  threshold_price DECIMAL(10,2),
  threshold_percentage DECIMAL(5,2), -- e.g., alert when 20% below average
  
  -- Location preferences
  max_distance DECIMAL(5,2) DEFAULT 5.0,
  preferred_stores VARCHAR(255)[],
  
  -- Status
  is_active BOOLEAN DEFAULT true,
  last_triggered TIMESTAMPTZ,
  trigger_count INTEGER DEFAULT 0,
  
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ,
  
  CONSTRAINT check_alert_config CHECK (
    (threshold_price IS NOT NULL OR threshold_percentage IS NOT NULL) AND
    (product_normalized IS NOT NULL OR category IS NOT NULL)
  )
);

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

-- Indexes for price alerts
CREATE INDEX IF NOT EXISTS idx_price_alerts_user_active 
  ON price_alerts(user_id, product_normalized)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_price_alerts_category 
  ON price_alerts(category)
  WHERE is_active = true AND category IS NOT NULL;