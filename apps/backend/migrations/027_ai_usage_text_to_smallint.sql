-- Migration: Convert ai_usage text columns to smallint enums
--
-- Enum mappings:
--   usage_type:     text=1, image=2, vision=3
--   billing_source: premium=1, credits=2, free=3
--   reasoning_level: minimal=1, low=2, medium=3, high=4

-- Step 0: Drop unused materialized view (depends on usage_type column) and its refresh function
DROP MATERIALIZED VIEW IF EXISTS ai_usage_monthly;
DROP FUNCTION IF EXISTS fn_refresh_ai_usage_monthly();

-- Steps 1-6: Convert text columns to smallint (skip if already converted)
DO $$
BEGIN
  -- Only run conversion if usage_type is still a text column
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'ai_usage' AND column_name = 'usage_type' AND data_type = 'text'
  ) THEN
    -- Step 1: Add new smallint columns
    ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS usage_type_id smallint;
    ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS billing_source_id smallint;
    ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS reasoning_level_id smallint;

    -- Step 2: Backfill from text values
    UPDATE ai_usage SET usage_type_id = CASE usage_type
      WHEN 'text' THEN 1 WHEN 'image' THEN 2 WHEN 'vision' THEN 3
    END
    WHERE usage_type_id IS NULL;

    UPDATE ai_usage SET billing_source_id = CASE billing_source
      WHEN 'premium' THEN 1 WHEN 'credits' THEN 2 WHEN 'free' THEN 3
    END
    WHERE billing_source_id IS NULL;

    UPDATE ai_usage SET reasoning_level_id = CASE reasoning_level
      WHEN 'minimal' THEN 1 WHEN 'low' THEN 2 WHEN 'medium' THEN 3 WHEN 'high' THEN 4
    END
    WHERE reasoning_level_id IS NULL AND reasoning_level IS NOT NULL;

    -- Step 3: Set NOT NULL and defaults on required columns
    ALTER TABLE ai_usage ALTER COLUMN usage_type_id SET NOT NULL;
    ALTER TABLE ai_usage ALTER COLUMN usage_type_id SET DEFAULT 1;
    ALTER TABLE ai_usage ALTER COLUMN billing_source_id SET NOT NULL;
    ALTER TABLE ai_usage ALTER COLUMN billing_source_id SET DEFAULT 1;

    -- Step 4: Add CHECK constraints on new columns
    ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_usage_type_id_check CHECK (usage_type_id BETWEEN 1 AND 3);
    ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_billing_source_id_check CHECK (billing_source_id BETWEEN 1 AND 3);
    ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_reasoning_level_id_check CHECK (reasoning_level_id BETWEEN 1 AND 4);

    -- Step 5: Drop old text columns (also drops their CHECK constraints)
    ALTER TABLE ai_usage DROP COLUMN usage_type;
    ALTER TABLE ai_usage DROP COLUMN billing_source;
    ALTER TABLE ai_usage DROP COLUMN reasoning_level;

    -- Step 6: Rename new columns to original names
    ALTER TABLE ai_usage RENAME COLUMN usage_type_id TO usage_type;
    ALTER TABLE ai_usage RENAME COLUMN billing_source_id TO billing_source;
    ALTER TABLE ai_usage RENAME COLUMN reasoning_level_id TO reasoning_level;
  ELSE
    -- Already converted; ensure defaults and constraints exist
    ALTER TABLE ai_usage ALTER COLUMN usage_type SET DEFAULT 1;
    ALTER TABLE ai_usage ALTER COLUMN billing_source SET DEFAULT 1;
  END IF;
END $$;

-- Step 7: Recreate fn_check_monthly_ai_budget with integer comparisons
CREATE OR REPLACE FUNCTION public.fn_check_monthly_ai_budget(p_user_id uuid, p_limit_cents numeric)
RETURNS TABLE(allowed boolean, used_cents numeric, limit_cents numeric, remaining_cents numeric, text_cost_cents numeric, image_cost_cents numeric, request_count bigint, image_count bigint)
    LANGUAGE plpgsql STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 1), 0) <= p_limit_cents AS allowed,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 1), 0) AS used_cents,
    p_limit_cents AS limit_cents,
    GREATEST(0, p_limit_cents - COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 1), 0)) AS remaining_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 1 AND au.billing_source = 1), 0) AS text_cost_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 2 AND au.billing_source = 1), 0) AS image_cost_cents,
    COUNT(*) FILTER (WHERE au.billing_source = 1) AS request_count,
    COALESCE(SUM(au.image_count) FILTER (WHERE au.billing_source = 1), 0) AS image_count
  FROM ai_usage au
  WHERE au.user_id = p_user_id
    AND au.created_at >= date_trunc('month', NOW());
END;
$$;

ALTER FUNCTION public.fn_check_monthly_ai_budget(uuid, numeric) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_check_monthly_ai_budget(uuid, numeric) TO db_app;

