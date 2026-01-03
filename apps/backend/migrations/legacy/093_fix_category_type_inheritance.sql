-- Migration: Fix category type inheritance
-- Description: Ensure all subcategories have the same type as their parent category.
-- This fixes any existing data where subcategories have a different type than their parent.

-- Fix existing subcategories that have different type than their parent
-- Only one level of depth exists since categories only support 2 levels (root + 1 subcategory level)
UPDATE categories child
SET type = parent.type,
    updated_at = NOW()
FROM categories parent
WHERE child.parent_id = parent.id
  AND child.type != parent.type;

-- Log how many were fixed (visible during migration only)
DO $$
DECLARE
  fixed_count INTEGER;
BEGIN
  -- Count would be 0 after the update above, so this is just informational
  SELECT COUNT(*) INTO fixed_count
  FROM categories child
  JOIN categories parent ON child.parent_id = parent.id
  WHERE child.type != parent.type;

  IF fixed_count > 0 THEN
    RAISE NOTICE 'Fixed % subcategories with mismatched types', fixed_count;
  END IF;
END $$;
