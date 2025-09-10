-- Create grocery list tables for smart list generation and optimization

-- Main grocery lists table
CREATE TABLE IF NOT EXISTS grocery_lists (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL, -- Firebase Auth UID
  
  -- List metadata
  name VARCHAR(255) NOT NULL,
  description TEXT,
  list_type VARCHAR(50) DEFAULT 'manual', -- 'manual', 'auto', 'smart', 'recurring'
  
  -- Optimization settings
  optimize_for VARCHAR(50) DEFAULT 'balanced', -- 'price', 'time', 'balanced'
  max_stores INTEGER DEFAULT 2,
  max_distance DECIMAL(5,2) DEFAULT 5.0, -- miles
  include_alternatives BOOLEAN DEFAULT true,
  use_community_data BOOLEAN DEFAULT true,
  
  -- Status and timing
  status VARCHAR(50) DEFAULT 'active', -- 'active', 'shopping', 'completed', 'archived'
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMPTZ,
  
  -- Generation metadata
  generation_method VARCHAR(50), -- 'manual', 'auto', 'ai_assisted'
  generation_time_ms INTEGER, -- Time taken to generate in milliseconds
  time_saved_minutes INTEGER, -- Estimated time saved vs manual creation
  
  -- Optimization results
  total_items INTEGER DEFAULT 0,
  estimated_cost DECIMAL(10,2),
  estimated_savings DECIMAL(10,2),
  optimized_route JSONB, -- Stores the multi-store optimization result
  
  CONSTRAINT check_positive_values CHECK (
    max_stores > 0 AND 
    max_distance > 0
  )
);

-- Grocery list items
CREATE TABLE IF NOT EXISTS grocery_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  list_id UUID NOT NULL,
  
  -- Product identification
  product_name VARCHAR(255) NOT NULL,
  product_normalized VARCHAR(255) GENERATED ALWAYS AS 
    (lower(regexp_replace(product_name, '[^a-zA-Z0-9 ]', '', 'g'))) STORED,
  brand VARCHAR(100),
  category VARCHAR(50),
  
  -- Quantity and units
  quantity DECIMAL(10,3) DEFAULT 1,
  unit_type VARCHAR(20), -- 'each', 'lb', 'oz', etc.
  
  -- Status
  checked BOOLEAN DEFAULT false,
  checked_at TIMESTAMPTZ,
  
  -- How it was added
  added_by VARCHAR(50) DEFAULT 'manual', -- 'manual', 'auto', 'suggested', 'recurring'
  suggestion_reason TEXT, -- Why it was suggested
  confidence_score DECIMAL(3,2), -- Confidence in the suggestion (0-1)
  
  -- Price intelligence
  user_historical_price DECIMAL(10,2), -- User's average price for this item
  community_avg_price DECIMAL(10,2), -- Community average price
  current_best_price DECIMAL(10,2), -- Best current price found
  recommended_store VARCHAR(255), -- Where to buy for best price
  
  -- Alternative products
  alternatives JSONB, -- Array of alternative products with prices
  
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  notes TEXT,
  
  CONSTRAINT fk_grocery_items_list 
    FOREIGN KEY (list_id) REFERENCES grocery_lists(id) ON DELETE CASCADE
);

-- Purchase patterns for predictive suggestions
CREATE TABLE IF NOT EXISTS purchase_patterns (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL,
  product_normalized VARCHAR(255) NOT NULL,
  
  -- Purchase frequency analysis
  purchase_count INTEGER DEFAULT 0,
  first_purchased DATE,
  last_purchased DATE,
  avg_frequency_days DECIMAL(10,2), -- Average days between purchases
  frequency_stddev DECIMAL(10,2), -- Standard deviation for consistency
  
  -- Quantity patterns
  typical_quantity DECIMAL(10,3),
  quantity_stddev DECIMAL(10,3),
  preferred_brand VARCHAR(100),
  preferred_store VARCHAR(255),
  
  -- Price patterns
  avg_price DECIMAL(10,2),
  min_price DECIMAL(10,2),
  max_price DECIMAL(10,2),
  last_price DECIMAL(10,2),
  
  -- Seasonal patterns
  seasonal_pattern JSONB, -- Monthly purchase frequency
  peak_months INTEGER[], -- Months with highest purchase frequency
  holiday_correlation VARCHAR(50)[], -- Holidays when frequently purchased
  
  -- Prediction scores
  days_since_last_purchase INTEGER GENERATED ALWAYS AS 
    (EXTRACT(DAY FROM CURRENT_DATE - last_purchased)::INTEGER) STORED,
  purchase_probability DECIMAL(3,2), -- Current probability of needing item
  
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  
  CONSTRAINT unique_user_product_pattern 
    UNIQUE(user_id, product_normalized)
);

-- Suggested items (items system thinks user might need)
CREATE TABLE IF NOT EXISTS suggested_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL,
  
  -- Product info
  product_normalized VARCHAR(255) NOT NULL,
  brand VARCHAR(100),
  typical_quantity DECIMAL(10,3),
  unit_type VARCHAR(20),
  
  -- Suggestion reasoning
  suggestion_type VARCHAR(50), -- 'pattern', 'seasonal', 'trending', 'complementary'
  suggestion_reason TEXT,
  confidence_score DECIMAL(3,2),
  urgency_score DECIMAL(3,2), -- How urgent/overdue the item is
  
  -- Price info
  last_price DECIMAL(10,2),
  current_best_price DECIMAL(10,2),
  
  -- User interaction
  status VARCHAR(50) DEFAULT 'pending', -- 'pending', 'accepted', 'dismissed', 'snoozed'
  responded_at TIMESTAMPTZ,
  snooze_until DATE,
  
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP + INTERVAL '7 days',
  
  CONSTRAINT unique_active_suggestion 
    UNIQUE(user_id, product_normalized)
    WHERE status = 'pending'
);

-- Indexes for grocery lists
CREATE INDEX IF NOT EXISTS idx_grocery_lists_user 
  ON grocery_lists(user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_grocery_lists_active 
  ON grocery_lists(user_id, status)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_grocery_items_list 
  ON grocery_items(list_id);

CREATE INDEX IF NOT EXISTS idx_grocery_items_unchecked 
  ON grocery_items(list_id)
  WHERE checked = false;

-- Indexes for purchase patterns
CREATE INDEX IF NOT EXISTS idx_purchase_patterns_user_product 
  ON purchase_patterns(user_id, product_normalized);

CREATE INDEX IF NOT EXISTS idx_purchase_patterns_probability 
  ON purchase_patterns(user_id, purchase_probability DESC)
  WHERE purchase_probability > 0.5;

-- Indexes for suggestions
CREATE INDEX IF NOT EXISTS idx_suggested_items_user_pending 
  ON suggested_items(user_id, urgency_score DESC)
  WHERE status = 'pending' AND expires_at > CURRENT_TIMESTAMP;

-- Update triggers
CREATE TRIGGER update_grocery_lists_updated_at BEFORE UPDATE ON grocery_lists
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_grocery_items_updated_at BEFORE UPDATE ON grocery_items
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_purchase_patterns_updated_at BEFORE UPDATE ON purchase_patterns
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();