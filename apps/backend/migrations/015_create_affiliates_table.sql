-- Migration: Create affiliates table
-- Description: Stores affiliate program information for opportunity detection
-- Author: System
-- Date: 2025-11-02

-- affiliates table: Stores all affiliate program data
CREATE TABLE IF NOT EXISTS affiliates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

  -- Identity
  affiliate_id TEXT NOT NULL UNIQUE, -- e.g., "hysa-cit-bank"
  name TEXT NOT NULL, -- e.g., "CIT Bank"
  partner TEXT NOT NULL, -- e.g., "CIT Bank"

  -- Classification
  category TEXT NOT NULL CHECK (category IN ('banking', 'loans', 'investing', 'subscriptions', 'debt', 'tax', 'business', 'saas', 'retail', 'real-estate')),
  tier INTEGER NOT NULL CHECK (tier IN (0, 1, 2, 3)), -- 0 = no MAU required

  -- Commission
  commission_amount INTEGER NOT NULL, -- in cents, e.g., 7500 = $75
  commission_type TEXT NOT NULL CHECK (commission_type IN ('one-time', 'recurring')),
  recurring_months INTEGER, -- for recurring: 12, 24, or NULL for lifetime

  -- Affiliate network
  networks TEXT[] NOT NULL, -- e.g., ['ShareASale', 'Impact', 'FlexOffers']
  affiliate_link TEXT NOT NULL,
  cookie_duration_days INTEGER NOT NULL, -- e.g., 30

  -- Requirements
  min_mau INTEGER NOT NULL DEFAULT 0, -- minimum monthly active users required
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'moderate', 'hard', 'very-hard')),
  approval_time_days TEXT NOT NULL, -- e.g., "2-5" or "3-7"

  -- Trigger configuration (JSON)
  trigger_config JSONB NOT NULL, -- detection rules as JSON

  -- Display
  description TEXT NOT NULL, -- short description for UI
  message_template TEXT NOT NULL, -- e.g., "You have ${checkingBalance} in checking..."
  ui_priority INTEGER NOT NULL DEFAULT 100, -- lower = higher priority in UI
  enabled BOOLEAN NOT NULL DEFAULT true,

  -- Metadata
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes
CREATE INDEX idx_affiliates_category ON affiliates(category);
CREATE INDEX idx_affiliates_tier ON affiliates(tier);
CREATE INDEX idx_affiliates_enabled ON affiliates(enabled);
CREATE INDEX idx_affiliates_ui_priority ON affiliates(ui_priority);

-- Composite index for common queries
CREATE INDEX idx_affiliates_tier_enabled_priority ON affiliates(tier, enabled, ui_priority);

-- Trigger to update updated_at
CREATE TRIGGER fn_trigger_update_affiliates_updated_at
  BEFORE UPDATE ON affiliates
  FOR EACH ROW
  EXECUTE FUNCTION fn_trigger_update_updated_at();

-- Comments
COMMENT ON TABLE affiliates IS 'Affiliate program information for opportunity detection';
COMMENT ON COLUMN affiliates.affiliate_id IS 'Unique identifier for the affiliate program (e.g., hysa-cit-bank)';
COMMENT ON COLUMN affiliates.tier IS '0 = no MAU required, 1 = 5k MAU, 2 = 25k MAU, 3 = 50k+ MAU';
COMMENT ON COLUMN affiliates.commission_amount IS 'Commission in cents (e.g., 7500 = $75.00)';
COMMENT ON COLUMN affiliates.trigger_config IS 'JSON configuration for opportunity detection rules';
COMMENT ON COLUMN affiliates.message_template IS 'Message template with ${variable} placeholders';
COMMENT ON COLUMN affiliates.ui_priority IS 'Display priority (lower = shown first)';
