-- Migration 087: Add expanded_description column to icon_set_items
--
-- This column stores an AI-generated expanded visual description that
-- can be used with small modifications to generate similar icons.

-- Add expanded_description column to icon_set_items
ALTER TABLE icon_set_items
ADD COLUMN IF NOT EXISTS expanded_description TEXT;

-- Add comment explaining the column
COMMENT ON COLUMN icon_set_items.expanded_description IS
  'AI-generated expanded visual description for generating variations';
