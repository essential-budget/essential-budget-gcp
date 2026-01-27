-- Migration: Admin functions for icon generation cost analysis, new user activity, and audit log counts

-- ============================================================================
-- FUNCTION: Average cost per icon generation quality level
-- ============================================================================
--
-- Usage:
--   SELECT * FROM admin_icon_gen_avg_cost_by_quality('day');
--   SELECT * FROM admin_icon_gen_avg_cost_by_quality('week');
--   SELECT * FROM admin_icon_gen_avg_cost_by_quality('month');
--   SELECT * FROM admin_icon_gen_avg_cost_by_quality('year');
--   SELECT * FROM admin_icon_gen_avg_cost_by_quality('all');

CREATE OR REPLACE FUNCTION admin_icon_gen_avg_cost_by_quality(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  quality TEXT,
  generations BIGINT,
  avg_cost_cents NUMERIC
) AS $$
DECLARE
  cutoff_time TIMESTAMPTZ;
BEGIN
  cutoff_time := CASE time_period
    WHEN 'day' THEN NOW() - INTERVAL '1 day'
    WHEN 'week' THEN NOW() - INTERVAL '7 days'
    WHEN 'month' THEN NOW() - INTERVAL '30 days'
    WHEN 'year' THEN NOW() - INTERVAL '365 days'
    WHEN 'all' THEN '1970-01-01'::TIMESTAMPTZ
    ELSE NOW() - INTERVAL '30 days'
  END;

  RETURN QUERY
  WITH generation_costs AS (
    SELECT
      a.correlation_id,
      CASE
        WHEN bool_or(a.model = 'imagen-4.0-fast-generate-001') THEN 'fast'
        WHEN bool_or(a.model = 'imagen-4.0-generate-001') THEN 'standard'
        WHEN bool_or(a.model = 'imagen-4.0-ultra-generate-001') THEN 'high'
      END AS quality,
      SUM(a.total_cost_cents) AS generation_cost_cents
    FROM ai_usage a
    WHERE a.model IN (
      'gemini-2.5-flash',
      'imagen-4.0-fast-generate-001',
      'imagen-4.0-generate-001',
      'imagen-4.0-ultra-generate-001',
      'vision-safesearch-text-detection',
      'natural-language-moderate-text'
    )
    AND a.created_at > cutoff_time
    GROUP BY a.correlation_id
  )
  SELECT
    COALESCE(gc.quality, 'OVERALL')::TEXT AS quality,
    COUNT(*)::BIGINT AS generations,
    ROUND(AVG(gc.generation_cost_cents), 2) AS avg_cost_cents
  FROM generation_costs gc
  WHERE gc.quality IS NOT NULL
  GROUP BY ROLLUP(gc.quality)
  ORDER BY CASE COALESCE(gc.quality, 'OVERALL')
    WHEN 'OVERALL' THEN 0
    WHEN 'fast' THEN 1
    WHEN 'standard' THEN 2
    WHEN 'high' THEN 3
  END;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_icon_gen_avg_cost_by_quality(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_icon_gen_avg_cost_by_quality(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: Cost per individual icon generation
-- ============================================================================
--
-- Usage:
--   SELECT * FROM admin_icon_gen_cost_per_gen('week');
--   SELECT * FROM admin_icon_gen_cost_per_gen('month') LIMIT 50;

CREATE OR REPLACE FUNCTION admin_icon_gen_cost_per_gen(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  correlation_id TEXT,
  quality TEXT,
  generation_cost_cents NUMERIC
) AS $$
DECLARE
  cutoff_time TIMESTAMPTZ;
BEGIN
  cutoff_time := CASE time_period
    WHEN 'day' THEN NOW() - INTERVAL '1 day'
    WHEN 'week' THEN NOW() - INTERVAL '7 days'
    WHEN 'month' THEN NOW() - INTERVAL '30 days'
    WHEN 'year' THEN NOW() - INTERVAL '365 days'
    WHEN 'all' THEN '1970-01-01'::TIMESTAMPTZ
    ELSE NOW() - INTERVAL '30 days'
  END;

  RETURN QUERY
  SELECT
    a.correlation_id::TEXT,
    CASE
      WHEN bool_or(a.model = 'imagen-4.0-fast-generate-001') THEN 'fast'
      WHEN bool_or(a.model = 'imagen-4.0-generate-001') THEN 'standard'
      WHEN bool_or(a.model = 'imagen-4.0-ultra-generate-001') THEN 'high'
    END::TEXT AS quality,
    SUM(a.total_cost_cents)::NUMERIC AS generation_cost_cents
  FROM ai_usage a
  WHERE a.model IN (
    'gemini-2.5-flash',
    'imagen-4.0-fast-generate-001',
    'imagen-4.0-generate-001',
    'imagen-4.0-ultra-generate-001',
    'vision-safesearch-text-detection',
    'natural-language-moderate-text'
  )
  AND a.created_at > cutoff_time
  GROUP BY a.correlation_id
  ORDER BY SUM(a.total_cost_cents) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_icon_gen_cost_per_gen(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_icon_gen_cost_per_gen(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: New user activity counts (excludes team/demo accounts)
-- ============================================================================
--
-- Usage:
--   SELECT * FROM admin_new_user_counts('week');
--   SELECT * FROM admin_new_user_counts('month');

CREATE OR REPLACE FUNCTION admin_new_user_counts(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  id UUID,
  created_at TIMESTAMPTZ,
  last_login TIMESTAMPTZ,
  timezone TEXT,
  budgets_owned BIGINT,
  accounts BIGINT,
  categories BIGINT,
  items BIGINT,
  item_event_changes BIGINT,
  history_items BIGINT,
  icon_sets BIGINT,
  icons BIGINT,
  themes BIGINT
) AS $$
DECLARE
  cutoff_time TIMESTAMPTZ;
BEGIN
  cutoff_time := CASE time_period
    WHEN 'day' THEN NOW() - INTERVAL '1 day'
    WHEN 'week' THEN NOW() - INTERVAL '7 days'
    WHEN 'month' THEN NOW() - INTERVAL '30 days'
    WHEN 'year' THEN NOW() - INTERVAL '365 days'
    WHEN 'all' THEN '1970-01-01'::TIMESTAMPTZ
    ELSE NOW() - INTERVAL '30 days'
  END;

  RETURN QUERY
  WITH owned_budgets AS (
    SELECT ba.shared_with_user_id AS user_id, ba.budget_id
    FROM budget_access ba
    WHERE ba.permission = 'owner'
      AND ba.accepted_at IS NOT NULL
  )
  SELECT
    u.id,
    u.created_at,
    u.last_login,
    us.timezone::TEXT,
    (SELECT COUNT(*) FROM owned_budgets ob WHERE ob.user_id = u.id)::BIGINT AS budgets_owned,
    (SELECT COUNT(*) FROM accounts ac JOIN owned_budgets ob ON ac.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS accounts,
    (SELECT COUNT(*) FROM categories cat JOIN owned_budgets ob ON cat.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS categories,
    (SELECT COUNT(*) FROM items it JOIN owned_budgets ob ON it.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS items,
    (SELECT COUNT(*) FROM item_event_changes iec JOIN owned_budgets ob ON iec.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS item_event_changes,
    (SELECT COUNT(*) FROM history h JOIN owned_budgets ob ON h.budget_id = ob.budget_id WHERE ob.user_id = u.id)::BIGINT AS history_items,
    (SELECT COUNT(*) FROM icon_sets s WHERE s.creator_id = u.id)::BIGINT AS icon_sets,
    (SELECT COUNT(*) FROM icon_set_items isi JOIN icon_sets s ON isi.icon_set_id = s.id WHERE s.creator_id = u.id)::BIGINT AS icons,
    (SELECT COUNT(*) FROM user_themes t WHERE t.user_id = u.id)::BIGINT AS themes
  FROM users u
  LEFT JOIN user_settings us ON us.user_id = u.id
  WHERE u.created_at > cutoff_time
    AND u.email NOT IN (
      'owner@example.com', 'owner@example.com', 'owner@example.com',
      'redacted@example.com', 'redacted@example.com',
      'owner@example.com', 'redacted@example.com'
    )
  ORDER BY u.created_at DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_new_user_counts(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_new_user_counts(TEXT) TO db_app;


-- ============================================================================
-- FUNCTION: Audit log counts by action
-- ============================================================================
-- Returns event counts grouped by action type
--
-- Usage:
--   SELECT * FROM admin_audit_log_counts('day');
--   SELECT * FROM admin_audit_log_counts('week');
--   SELECT * FROM admin_audit_log_counts('month');
--   SELECT * FROM admin_audit_log_counts('all');

CREATE OR REPLACE FUNCTION admin_audit_log_counts(time_period TEXT DEFAULT 'month')
RETURNS TABLE (
  action TEXT,
  event_count BIGINT,
  unique_users BIGINT,
  earliest TIMESTAMPTZ,
  latest TIMESTAMPTZ
) AS $$
DECLARE
  cutoff_time TIMESTAMPTZ;
BEGIN
  cutoff_time := CASE time_period
    WHEN 'day' THEN NOW() - INTERVAL '1 day'
    WHEN 'week' THEN NOW() - INTERVAL '7 days'
    WHEN 'month' THEN NOW() - INTERVAL '30 days'
    WHEN 'year' THEN NOW() - INTERVAL '365 days'
    WHEN 'all' THEN '1970-01-01'::TIMESTAMPTZ
    ELSE NOW() - INTERVAL '30 days'
  END;

  RETURN QUERY
  SELECT
    al.action::TEXT,
    COUNT(*)::BIGINT AS event_count,
    COUNT(DISTINCT al.user_id)::BIGINT AS unique_users,
    MIN(al.created_at) AS earliest,
    MAX(al.created_at) AS latest
  FROM audit_logs al
  WHERE al.created_at > cutoff_time
  GROUP BY al.action
  ORDER BY COUNT(*) DESC;
END;
$$ LANGUAGE plpgsql STABLE;

ALTER FUNCTION admin_audit_log_counts(TEXT) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION admin_audit_log_counts(TEXT) TO db_app;
