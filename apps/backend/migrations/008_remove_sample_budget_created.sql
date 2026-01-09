-- Migration: Remove sample_budget_created column
-- This column is redundant - welcome dialog appearance is already controlled by checking if user has budgets

ALTER TABLE user_settings DROP COLUMN IF EXISTS sample_budget_created;
