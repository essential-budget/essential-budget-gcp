-- Create optimized indexes for receipt tracking and search

-- Primary access patterns
CREATE INDEX IF NOT EXISTS idx_receipts_user_date 
  ON receipts(user_id, transaction_date DESC);

-- Merchant analysis
CREATE INDEX IF NOT EXISTS idx_receipts_merchant 
  ON receipts(merchant_normalized, transaction_date DESC);

-- Full-text search (GIN index for tsvector)
CREATE INDEX IF NOT EXISTS idx_receipts_search 
  ON receipts USING GIN(search_vector);

-- Geographic queries
CREATE INDEX IF NOT EXISTS idx_receipts_location 
  ON receipts(state, city, transaction_date DESC);

-- Geographic GIST index disabled (requires earthdistance extension)
-- CREATE INDEX IF NOT EXISTS idx_receipts_geo 
--   ON receipts USING GIST(ll_to_earth(latitude, longitude))
--   WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- Recent data optimization (most queries are for recent data)
-- Note: Partial index with CURRENT_DATE disabled (not immutable)
CREATE INDEX IF NOT EXISTS idx_receipts_recent 
  ON receipts(user_id, transaction_date DESC) 
  WHERE transaction_date > '2024-01-01';

-- Receipt items indexes
CREATE INDEX IF NOT EXISTS idx_items_receipt 
  ON receipt_items(receipt_id);

CREATE INDEX IF NOT EXISTS idx_items_price_analysis 
  ON receipt_items(product_normalized, unit_price, quantity);

CREATE INDEX IF NOT EXISTS idx_items_brand_price 
  ON receipt_items(brand, product_normalized, unit_price)
  WHERE brand IS NOT NULL;

-- Store locations indexes
CREATE INDEX IF NOT EXISTS idx_store_locations_merchant 
  ON store_locations(merchant_normalized);

-- Geographic GIST index disabled (requires earthdistance extension)
-- CREATE INDEX IF NOT EXISTS idx_store_locations_geo 
--   ON store_locations USING GIST(ll_to_earth(latitude, longitude))
--   WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- Partial indexes for common queries
CREATE INDEX IF NOT EXISTS idx_receipts_high_value 
  ON receipts(user_id, transaction_date DESC)
  WHERE total > 100;

CREATE INDEX IF NOT EXISTS idx_items_discounted 
  ON receipt_items(product_normalized, discount)
  WHERE discount > 0;