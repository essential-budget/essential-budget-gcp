-- Migration: 016_amazon_products.sql
-- Description: Create amazon_products table for curated affiliate product recommendations
-- Uses PostgreSQL full-text search to match products against user category names

-- ============================================================================
-- TABLE: amazon_products
-- ============================================================================

CREATE TABLE amazon_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Amazon product identifiers
  asin VARCHAR(20) NOT NULL UNIQUE,
  name VARCHAR(500) NOT NULL,

  -- Affiliate link (includes tracking tag)
  affiliate_link TEXT NOT NULL,

  -- Product details
  image_url TEXT,
  rating DECIMAL(2,1) NOT NULL CHECK (rating >= 4.0 AND rating <= 5.0),
  price_cents INTEGER CHECK (price_cents IS NULL OR price_cents > 0),

  -- Full-text search vector for category matching
  -- Contains keywords like: "pet dog cat food treats animal puppy kitten"
  category_keywords TSVECTOR NOT NULL,

  -- For manual curation and prioritization
  category_name VARCHAR(100) NOT NULL,  -- Human-readable: "Pet Supplies"
  commission_percent DECIMAL(4,2) CHECK (commission_percent IS NULL OR commission_percent >= 0),
  priority INTEGER DEFAULT 0,  -- Higher = shown first within category

  -- Status
  enabled BOOLEAN DEFAULT true,

  -- Timestamps
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- ============================================================================
-- INDEXES
-- ============================================================================

-- Full-text search index (GIN for fast TSVECTOR queries)
CREATE INDEX idx_amazon_products_keywords ON amazon_products USING GIN(category_keywords);

-- Filter by enabled status (partial index for efficiency)
CREATE INDEX idx_amazon_products_enabled ON amazon_products(enabled) WHERE enabled = true;

-- Category name lookup (for admin/reporting)
CREATE INDEX idx_amazon_products_category_name ON amazon_products(category_name);

-- ============================================================================
-- PERMISSIONS
-- ============================================================================

ALTER TABLE amazon_products OWNER TO db_owner;
GRANT SELECT ON amazon_products TO db_app;

-- ============================================================================
-- COMMENTS
-- ============================================================================

COMMENT ON TABLE amazon_products IS 'Curated Amazon affiliate products matched to user categories via full-text search';
COMMENT ON COLUMN amazon_products.asin IS 'Amazon Standard Identification Number - unique product identifier';
COMMENT ON COLUMN amazon_products.category_keywords IS 'TSVECTOR for full-text matching against user category names';
COMMENT ON COLUMN amazon_products.category_name IS 'Human-readable category for admin UI and reporting';
COMMENT ON COLUMN amazon_products.priority IS 'Higher values shown first within matched category (default 0)';
COMMENT ON COLUMN amazon_products.rating IS 'Product rating from Amazon (4.0-5.0 stars only)';

