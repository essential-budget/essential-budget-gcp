-- Migration: Update font_size maximum to 2.0
-- Description: Increases font size maximum from 1.5 to 2.0 (200%)

-- Drop the existing check constraint
ALTER TABLE user_settings
DROP CONSTRAINT IF EXISTS user_settings_font_size_check;

-- Add new check constraint with updated range
ALTER TABLE user_settings
ADD CONSTRAINT user_settings_font_size_check CHECK (font_size BETWEEN 0.85 AND 2.0);

-- Update comment to reflect new range
COMMENT ON COLUMN user_settings.font_size IS 'Font size scale for accessibility (0.85-2.0, default 1.0)';
