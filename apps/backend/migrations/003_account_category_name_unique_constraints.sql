-- Migration: Add unique constraints on account and category names within a budget
-- Prevents duplicate names (case-insensitive) within the same budget

-- ============================================================================
-- ACCOUNTS
-- ============================================================================

-- First, fix any existing duplicate account names by appending a number suffix
WITH account_duplicates AS (
  SELECT
    id,
    name,
    ROW_NUMBER() OVER (PARTITION BY budget_id, LOWER(name) ORDER BY created_at, id) as rn
  FROM accounts
),
accounts_to_rename AS (
  SELECT id, name, rn
  FROM account_duplicates
  WHERE rn > 1
)
UPDATE accounts a
SET name = atr.name || ' (' || atr.rn || ')'
FROM accounts_to_rename atr
WHERE a.id = atr.id;

-- Create unique index for case-insensitive account name uniqueness per budget
CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_budget_name_unique
ON accounts (budget_id, LOWER(name));

-- ============================================================================
-- CATEGORIES
-- ============================================================================

-- Fix any existing duplicate category names by appending a number suffix
WITH category_duplicates AS (
  SELECT
    id,
    name,
    ROW_NUMBER() OVER (PARTITION BY budget_id, LOWER(name) ORDER BY created_at, id) as rn
  FROM categories
),
categories_to_rename AS (
  SELECT id, name, rn
  FROM category_duplicates
  WHERE rn > 1
)
UPDATE categories c
SET name = ctr.name || ' (' || ctr.rn || ')'
FROM categories_to_rename ctr
WHERE c.id = ctr.id;

-- Create unique index for case-insensitive category name uniqueness per budget
CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_budget_name_unique
ON categories (budget_id, LOWER(name));

-- Grant permissions (just to be safe/consistent)
GRANT SELECT, INSERT, UPDATE, DELETE ON accounts TO db_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON categories TO db_app;
