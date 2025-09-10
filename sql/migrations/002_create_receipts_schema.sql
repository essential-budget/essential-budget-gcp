-- Create receipts table with partitioning for indefinite storage (20+ years)
-- Includes full-text search support and geographic data

-- Main receipts table with partitioning for indefinite storage
CREATE TABLE IF NOT EXISTS receipts (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL, -- Firebase Auth UID
  
  -- Merchant data
  merchant VARCHAR(255) NOT NULL,
  merchant_normalized VARCHAR(255) GENERATED ALWAYS AS (lower(trim(merchant))) STORED,
  merchant_category VARCHAR(50),
  store_location_id UUID,
  
  -- Geographic data for price analysis
  latitude DECIMAL(10,8),
  longitude DECIMAL(11,8),
  city VARCHAR(100),
  state VARCHAR(50),
  zip VARCHAR(10),
  country VARCHAR(2) DEFAULT 'US',
  
  -- Transaction data
  transaction_date DATE NOT NULL,
  transaction_time TIME,
  total DECIMAL(10,2) NOT NULL CHECK (total >= 0),
  subtotal DECIMAL(10,2),
  tax DECIMAL(10,2),
  tip DECIMAL(10,2),
  payment_method VARCHAR(50),
  
  -- Full content preservation for indefinite storage
  image_url TEXT NOT NULL,              -- High-res image in Firebase Storage
  image_path TEXT NOT NULL,             -- Storage path for deletion
  ocr_text TEXT,                        -- Complete OCR text preserved
  ai_parsed_json JSONB,                 -- Full AI parsing result
  
  -- Metadata
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  ocr_confidence DECIMAL(3,2),
  ai_confidence DECIMAL(3,2),
  processing_version VARCHAR(20),
  
  -- Search optimization
  search_vector tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', coalesce(merchant, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(ocr_text, '')), 'B')
  ) STORED
) PARTITION BY RANGE (transaction_date);

-- Create partitions for current and next few years
CREATE TABLE IF NOT EXISTS receipts_2024 PARTITION OF receipts 
  FOR VALUES FROM ('2024-01-01') TO ('2025-01-01');
CREATE TABLE IF NOT EXISTS receipts_2025 PARTITION OF receipts 
  FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
CREATE TABLE IF NOT EXISTS receipts_2026 PARTITION OF receipts 
  FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
CREATE TABLE IF NOT EXISTS receipts_2027 PARTITION OF receipts 
  FOR VALUES FROM ('2027-01-01') TO ('2028-01-01');

-- Receipt items table (also partitioned)
CREATE TABLE IF NOT EXISTS receipt_items (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  receipt_id UUID NOT NULL,
  
  -- Product identification
  product_name TEXT NOT NULL,
  product_normalized VARCHAR(255) GENERATED ALWAYS AS 
    (lower(regexp_replace(product_name, '[^a-zA-Z0-9 ]', '', 'g'))) STORED,
  brand VARCHAR(100),
  category VARCHAR(50),
  barcode VARCHAR(50),
  
  -- Pricing for trend analysis
  quantity DECIMAL(10,3) DEFAULT 1,
  unit_type VARCHAR(20),  -- 'each', 'lb', 'oz', 'gallon', etc.
  price DECIMAL(10,2),
  unit_price DECIMAL(10,4) GENERATED ALWAYS AS (price / NULLIF(quantity, 0)) STORED,
  total_price DECIMAL(10,2),
  discount DECIMAL(10,2),
  
  -- Metadata
  confidence_score DECIMAL(3,2),
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  
  CONSTRAINT fk_receipt_items_receipt 
    FOREIGN KEY (receipt_id) REFERENCES receipts(id) ON DELETE CASCADE
) PARTITION BY RANGE (created_at);

-- Create partitions for receipt_items
CREATE TABLE IF NOT EXISTS receipt_items_2024 PARTITION OF receipt_items 
  FOR VALUES FROM ('2024-01-01') TO ('2025-01-01');
CREATE TABLE IF NOT EXISTS receipt_items_2025 PARTITION OF receipt_items 
  FOR VALUES FROM ('2025-01-01') TO ('2026-01-01');
CREATE TABLE IF NOT EXISTS receipt_items_2026 PARTITION OF receipt_items 
  FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
CREATE TABLE IF NOT EXISTS receipt_items_2027 PARTITION OF receipt_items 
  FOR VALUES FROM ('2027-01-01') TO ('2028-01-01');

-- Store locations table
CREATE TABLE IF NOT EXISTS store_locations (
  id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  merchant_normalized VARCHAR(255) NOT NULL,
  
  -- Location details
  street_address TEXT,
  city VARCHAR(100),
  state VARCHAR(50),
  zip VARCHAR(10),
  country VARCHAR(2) DEFAULT 'US',
  latitude DECIMAL(10,8),
  longitude DECIMAL(11,8),
  
  -- Store metadata
  phone VARCHAR(20),
  store_number VARCHAR(50),
  is_verified BOOLEAN DEFAULT false,
  
  created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
  
  CONSTRAINT unique_store_location 
    UNIQUE(merchant_normalized, street_address, city, state)
);

-- Trigger to update the updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = CURRENT_TIMESTAMP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER update_receipts_updated_at BEFORE UPDATE ON receipts
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

CREATE TRIGGER update_store_locations_updated_at BEFORE UPDATE ON store_locations
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();