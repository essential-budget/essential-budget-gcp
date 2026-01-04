-- Migration: Add unique constraint on item names within a budget
-- Prevents duplicate item names (case-insensitive) within the same budget

-- First, fix any existing duplicates by appending a number suffix
-- This uses a CTE to identify duplicates and rename all but the first one
WITH duplicates AS (
  SELECT
    id,
    name,
    ROW_NUMBER() OVER (PARTITION BY budget_id, LOWER(name) ORDER BY created_at, id) as rn
  FROM items
),
to_rename AS (
  SELECT id, name, rn
  FROM duplicates
  WHERE rn > 1
)
UPDATE items i
SET name = tr.name || ' (' || tr.rn || ')'
FROM to_rename tr
WHERE i.id = tr.id;

-- Create unique index for case-insensitive name uniqueness per budget
CREATE UNIQUE INDEX IF NOT EXISTS idx_items_budget_name_unique
ON items (budget_id, LOWER(name));

-- Grant permissions
GRANT SELECT, INSERT, UPDATE, DELETE ON items TO db_app;
