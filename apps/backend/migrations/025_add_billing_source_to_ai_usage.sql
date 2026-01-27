-- Migration: Replace `free` boolean with `billing_source` text column on ai_usage
-- Values: 'premium' (counts toward monthly budget), 'credits' (paid via icon credits), 'free' (platform cost)

-- Add new column with default
ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS billing_source text NOT NULL DEFAULT 'premium';

-- Add check constraint (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ai_usage_billing_source_check'
  ) THEN
    ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_billing_source_check
      CHECK (billing_source IN ('premium', 'credits', 'free'));
  END IF;
END $$;

-- Backfill using endpoint names
-- Icon set icon generation → 'credits' (paid via icon credits)
UPDATE ai_usage SET billing_source = 'credits'
WHERE billing_source = 'premium'
  AND endpoint LIKE 'generate.iconSetIcon%';

-- Platform moderation → 'free' (platform cost, free to user)
UPDATE ai_usage SET billing_source = 'free'
WHERE billing_source = 'premium'
  AND (
    endpoint IN (
      'themes.publish.moderation',
      'icon-sets.publish.moderation',
      'users.profile.moderation'
    )
    OR (
      model IN ('natural-language-moderate-text', 'vision-safesearch-text-detection')
      AND endpoint NOT LIKE 'generate.iconSetIcon%'
    )
  );

-- Drop old column and index
ALTER TABLE ai_usage DROP COLUMN IF EXISTS free;
DROP INDEX IF EXISTS idx_ai_usage_free;

-- Create index on new column (idempotent)
CREATE INDEX IF NOT EXISTS idx_ai_usage_billing_source ON ai_usage (billing_source);

-- Recreate function to use billing_source instead of free
CREATE OR REPLACE FUNCTION public.fn_check_monthly_ai_budget(p_user_id uuid, p_limit_cents numeric)
RETURNS TABLE(allowed boolean, used_cents numeric, limit_cents numeric, remaining_cents numeric, text_cost_cents numeric, image_cost_cents numeric, request_count bigint, image_count bigint)
    LANGUAGE plpgsql STABLE
AS $$
BEGIN
  RETURN QUERY
  SELECT
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 'premium'), 0) <= p_limit_cents AS allowed,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 'premium'), 0) AS used_cents,
    p_limit_cents AS limit_cents,
    GREATEST(0, p_limit_cents - COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.billing_source = 'premium'), 0)) AS remaining_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 'text' AND au.billing_source = 'premium'), 0) AS text_cost_cents,
    COALESCE(SUM(au.total_cost_cents) FILTER (WHERE au.usage_type = 'image' AND au.billing_source = 'premium'), 0) AS image_cost_cents,
    COUNT(*) FILTER (WHERE au.billing_source = 'premium') AS request_count,
    COALESCE(SUM(au.image_count) FILTER (WHERE au.billing_source = 'premium'), 0) AS image_count
  FROM ai_usage au
  WHERE au.user_id = p_user_id
    AND au.created_at >= date_trunc('month', NOW());
END;
$$;

ALTER FUNCTION public.fn_check_monthly_ai_budget(uuid, numeric) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_check_monthly_ai_budget(uuid, numeric) TO db_app;
