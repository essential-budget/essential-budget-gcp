-- Migration: 031_google_fonts_cache
-- Description: Create table to cache valid Google Font names for validation
-- This table is populated by a daily cron job that fetches from Google Fonts API

-- ============================================================================
-- GOOGLE FONTS CACHE TABLE
-- ============================================================================

CREATE TABLE google_fonts (
  family TEXT PRIMARY KEY,              -- Exact case-sensitive font family name
  category TEXT NOT NULL,               -- serif, sans-serif, display, handwriting, monospace
  variants TEXT[] NOT NULL DEFAULT '{}', -- Available variants: regular, 700, italic, etc.
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Index for category filtering (if we want to show fonts by category)
CREATE INDEX idx_google_fonts_category ON google_fonts(category);

-- Set ownership and permissions
ALTER TABLE google_fonts OWNER TO db_owner;
GRANT SELECT ON google_fonts TO db_app;

-- The cron job will need INSERT/UPDATE/DELETE to sync the table
GRANT INSERT, UPDATE, DELETE ON google_fonts TO db_app;

COMMENT ON TABLE google_fonts IS 'Cache of valid Google Font family names, synced daily from Google Fonts API';
COMMENT ON COLUMN google_fonts.family IS 'Exact case-sensitive font family name (e.g., "Open Sans", "Roboto")';
COMMENT ON COLUMN google_fonts.category IS 'Font category: serif, sans-serif, display, handwriting, monospace';
COMMENT ON COLUMN google_fonts.variants IS 'Available font variants/weights';
COMMENT ON COLUMN google_fonts.fetched_at IS 'When this font was last fetched from Google Fonts API';
