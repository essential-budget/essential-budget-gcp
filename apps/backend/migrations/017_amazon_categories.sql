-- Amazon Categories Table
-- Stores Amazon category page links for affiliate matching.
-- Used for category-level recommendations before PA-API access,
-- and as category groupings for products after PA-API access.

-- Create table
CREATE TABLE IF NOT EXISTS amazon_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  affiliate_link TEXT NOT NULL,
  icon_name TEXT,
  category_keywords TSVECTOR NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  enabled BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Set ownership
ALTER TABLE amazon_categories OWNER TO db_owner;

-- Grant permissions
GRANT SELECT, INSERT, UPDATE, DELETE ON amazon_categories TO db_app;

-- Create index for full-text search
CREATE INDEX IF NOT EXISTS idx_amazon_categories_keywords
  ON amazon_categories USING GIN (category_keywords);

-- Create index for enabled categories
CREATE INDEX IF NOT EXISTS idx_amazon_categories_enabled
  ON amazon_categories (enabled) WHERE enabled = true;

-- Add foreign key to amazon_products (optional, links products to categories)
-- Using category_name match instead of FK for flexibility
CREATE INDEX IF NOT EXISTS idx_amazon_products_category_name
  ON amazon_products (category_name);

-- Add comment
COMMENT ON TABLE amazon_categories IS 'Amazon category page links for affiliate recommendations';
