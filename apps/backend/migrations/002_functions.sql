-- ============================================================================
-- UTILITY FUNCTIONS FOR REUSABLE SQL LOGIC
-- ============================================================================
-- These functions provide simple, reusable logic that stored procedures can call.
-- Functions are for calculations and transformations, not complex business logic.

-- Function to calculate MD5 hash of entity data for change detection
CREATE OR REPLACE FUNCTION fn_generate_entity_hash(data TEXT)
RETURNS TEXT AS $$
BEGIN
  RETURN MD5(data);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to check if a day number represents last day of month (32)
CREATE OR REPLACE FUNCTION fn_is_last_day_indicator(day_number INTEGER)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN day_number = 32;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to get the last day of month number for a given date
CREATE OR REPLACE FUNCTION fn_get_last_day_of_month(p_date DATE)
RETURNS INTEGER AS $$
BEGIN
  RETURN EXTRACT(DAY FROM (
    DATE_TRUNC('month', p_date) + INTERVAL '1 month' - INTERVAL '1 day'
  ))::INTEGER;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to normalize a date to noon UTC for timezone-safe operations
CREATE OR REPLACE FUNCTION fn_normalize_date_to_noon_utc(p_date DATE)
RETURNS TIMESTAMP WITH TIME ZONE AS $$
BEGIN
  RETURN p_date::TIMESTAMP AT TIME ZONE 'UTC' + INTERVAL '12 hours';
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to calculate next occurrence date for a schedule
CREATE OR REPLACE FUNCTION fn_calculate_next_occurrence(
  p_base_date DATE,
  p_is_weekly BOOLEAN,
  p_interval_every INTEGER
) RETURNS DATE AS $$
BEGIN
  IF p_is_weekly THEN
    RETURN p_base_date + (p_interval_every * INTERVAL '1 week')::INTERVAL;
  ELSE
    -- For monthly, handle edge cases like Jan 31 -> Feb 28/29
    RETURN (p_base_date + (p_interval_every * INTERVAL '1 month'))::DATE;
  END IF;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to check if user has access to budget (ownership or sharing)
-- STABLE: Result won't change within transaction (enables RLS query optimization)
CREATE OR REPLACE FUNCTION fn_user_can_access_budget(
  p_user_id UUID,
  p_budget_id UUID,
  p_required_permission TEXT DEFAULT 'view'
) RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  v_has_access BOOLEAN;
BEGIN
  -- Check if user owns the budget
  SELECT EXISTS(
    SELECT 1 FROM budgets
    WHERE id = p_budget_id AND user_id = p_user_id
  ) INTO v_has_access;

  IF v_has_access THEN
    RETURN TRUE;
  END IF;

  -- Check if budget is shared with user
  IF p_required_permission = 'view' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_shares
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  ELSIF p_required_permission = 'edit' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_shares
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND permission IN ('edit', 'owner')
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  ELSIF p_required_permission = 'owner' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_shares
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND permission = 'owner'
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  END IF;

  RETURN v_has_access;
END;
$$;

-- Function to validate account belongs to budget
CREATE OR REPLACE FUNCTION fn_validate_account_budget(
  p_account_id UUID,
  p_budget_id UUID
) RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS(
    SELECT 1 FROM accounts
    WHERE id = p_account_id AND budget_id = p_budget_id
  );
END;
$$ LANGUAGE plpgsql;

-- Function to validate category belongs to budget
CREATE OR REPLACE FUNCTION fn_validate_category_budget(
  p_category_id UUID,
  p_budget_id UUID
) RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS(
    SELECT 1 FROM categories
    WHERE id = p_category_id AND budget_id = p_budget_id
  );
END;
$$ LANGUAGE plpgsql;

-- Function to generate full text search terms from text
CREATE OR REPLACE FUNCTION fn_generate_search_terms(p_text TEXT)
RETURNS TEXT[] AS $$
DECLARE
  v_terms TEXT[];
BEGIN
  IF p_text IS NULL THEN
    RETURN ARRAY[]::TEXT[];
  END IF;

  -- Split by spaces and convert to lowercase
  v_terms := string_to_array(lower(p_text), ' ');

  -- Remove empty strings and duplicates
  v_terms := ARRAY(
    SELECT DISTINCT term
    FROM unnest(v_terms) AS term
    WHERE term != '' AND length(term) > 1
  );

  RETURN v_terms;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Function to calculate account balance after transactions
CREATE OR REPLACE FUNCTION fn_calculate_account_balance(
  p_account_id UUID,
  p_as_of_date DATE DEFAULT NULL
) RETURNS INTEGER AS $$ -- Returns amount in minor units (cents)
DECLARE
  v_balance INTEGER;
  v_transactions_sum INTEGER;
BEGIN
  -- Get base account balance
  SELECT balance INTO v_balance FROM accounts WHERE id = p_account_id;

  IF v_balance IS NULL THEN
    RETURN 0;
  END IF;

  -- Add up all transactions affecting this account
  SELECT COALESCE(SUM(
    CASE
      WHEN c.type = 'I' THEN t.amount  -- Income adds to balance
      WHEN c.type = 'E' THEN -t.amount -- Expense subtracts from balance
      ELSE 0
    END
  ), 0) INTO v_transactions_sum
  FROM transactions t
  JOIN item_event_changes iec ON t.item_event_change_id = iec.id
  JOIN items i ON iec.item_id = i.id
  JOIN categories c ON i.category_id = c.id
  WHERE iec.account_id = p_account_id
    AND iec.status = 'P' -- Only paid transactions affect balance
    AND (p_as_of_date IS NULL OR t.date <= p_as_of_date);

  RETURN v_balance + v_transactions_sum;
END;
$$ LANGUAGE plpgsql;

-- Currency formatting is handled by the frontend
-- Backend stores and returns all currency values as integers (minor units)

-- Function to check if a transaction hash already exists
CREATE OR REPLACE FUNCTION fn_transaction_hash_exists(
  p_item_id UUID,
  p_hash VARCHAR(64)
) RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS(
    SELECT 1 FROM transaction_hashes
    WHERE item_id = p_item_id AND hash = p_hash
  );
END;
$$ LANGUAGE plpgsql;

-- Function to clean old transaction hashes (keep last 90 days)
CREATE OR REPLACE FUNCTION fn_cleanup_old_transaction_hashes(
  p_item_id UUID,
  p_days_to_keep INTEGER DEFAULT 90
) RETURNS INTEGER AS $$
DECLARE
  v_deleted_count INTEGER;
BEGIN
  DELETE FROM transaction_hashes
  WHERE item_id = p_item_id
    AND processed_date < CURRENT_DATE - (p_days_to_keep || ' days')::INTERVAL;

  GET DIAGNOSTICS v_deleted_count = ROW_COUNT;
  RETURN v_deleted_count;
END;
$$ LANGUAGE plpgsql;

-- Function to validate subscription tier access
CREATE OR REPLACE FUNCTION fn_check_subscription_access(
  p_user_id UUID,
  p_required_tier TEXT DEFAULT 'free'
) RETURNS BOOLEAN AS $$
DECLARE
  v_user_tier TEXT;
  v_tier_level INTEGER;
  v_required_level INTEGER;
BEGIN
  -- Get user's current subscription tier
  SELECT tier INTO v_user_tier
  FROM subscriptions
  WHERE user_id = p_user_id
    AND status IN ('active', 'trial')
    AND (expires_at IS NULL OR expires_at > NOW());

  -- Default to free if no subscription
  v_user_tier := COALESCE(v_user_tier, 'free');

  -- Convert tiers to numeric levels for comparison
  v_tier_level := CASE v_user_tier
    WHEN 'enterprise' THEN 4
    WHEN 'premium' THEN 3
    WHEN 'basic' THEN 2
    WHEN 'free' THEN 1
    ELSE 0
  END;

  v_required_level := CASE p_required_tier
    WHEN 'enterprise' THEN 4
    WHEN 'premium' THEN 3
    WHEN 'basic' THEN 2
    WHEN 'free' THEN 1
    ELSE 0
  END;

  RETURN v_tier_level >= v_required_level;
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- RECEIPT AND GROCERY SEARCH FUNCTIONS
-- ============================================================================

-- Main receipt search function with ranking
CREATE OR REPLACE FUNCTION fn_search_receipts(
  p_user_id UUID,
  p_search_text TEXT,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  merchant VARCHAR,
  merchant_category VARCHAR,
  transaction_date DATE,
  total INTEGER, -- Amount in minor units (cents)
  ocr_text TEXT,
  rank REAL,
  headline TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  SELECT
    r.id,
    r.merchant,
    r.merchant_category,
    r.transaction_date,
    r.total,
    r.ocr_text,
    ts_rank(r.search_vector, plainto_tsquery('english', p_search_text)) as rank,
    ts_headline('english',
      COALESCE(r.merchant, '') || ' ' || COALESCE(r.ocr_text, ''),
      plainto_tsquery('english', p_search_text),
      'MaxWords=50, MinWords=20, ShortWord=3, HighlightAll=FALSE'
    ) as headline
  FROM receipts r
  WHERE
    r.user_id = p_user_id AND
    r.search_vector @@ plainto_tsquery('english', p_search_text)
  ORDER BY rank DESC, r.transaction_date DESC
  LIMIT p_limit
  OFFSET p_offset;
END;
$$;

-- Search receipt items across all receipts
CREATE OR REPLACE FUNCTION fn_search_receipt_items(
  p_user_id UUID,
  p_product_search TEXT,
  p_limit INTEGER DEFAULT 50
)
RETURNS TABLE (
  receipt_id UUID,
  item_id UUID,
  product_name TEXT,
  brand VARCHAR,
  price INTEGER, -- Amount in minor units (cents)
  quantity DECIMAL,
  merchant VARCHAR,
  transaction_date DATE
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  SELECT
    r.id as receipt_id,
    ri.id as item_id,
    ri.product_name,
    ri.brand,
    ri.price,
    ri.quantity,
    r.merchant,
    r.transaction_date
  FROM receipt_items ri
  JOIN receipts r ON ri.receipt_id = r.id
  WHERE
    r.user_id = p_user_id AND
    (
      ri.product_normalized ILIKE '%' || lower(p_product_search) || '%' OR
      ri.brand ILIKE '%' || p_product_search || '%'
    )
  ORDER BY r.transaction_date DESC
  LIMIT p_limit;
END;
$$;

-- Analyze purchase patterns for predictive suggestions
CREATE OR REPLACE FUNCTION fn_analyze_purchase_patterns(
  p_user_id UUID,
  p_min_purchases INTEGER DEFAULT 3,
  p_lookback_months INTEGER DEFAULT 6
)
RETURNS TABLE (
  product_normalized VARCHAR,
  brand VARCHAR,
  typical_quantity DECIMAL,
  preferred_store VARCHAR,
  purchase_count BIGINT,
  last_purchased DATE,
  days_since INTEGER,
  avg_frequency_days DECIMAL,
  frequency_stddev DECIMAL,
  purchase_probability DECIMAL,
  suggestion_reason TEXT
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  WITH purchase_frequency AS (
    SELECT
      ri.product_normalized,
      ri.brand,
      AVG(ri.quantity)::DECIMAL as typical_quantity,
      MODE() WITHIN GROUP (ORDER BY r.merchant_normalized) as preferred_store,
      COUNT(*) as purchase_count,
      MAX(r.transaction_date) as last_purchased,
      (CURRENT_DATE - MAX(r.transaction_date))::INTEGER as days_since,

      -- Calculate average days between purchases
      CASE
        WHEN COUNT(*) > 1 THEN
          EXTRACT(DAYS FROM (
            MAX(r.transaction_date) - MIN(r.transaction_date)
          ))::DECIMAL / NULLIF(COUNT(*) - 1, 0)
        ELSE NULL
      END as avg_frequency_days,

      -- Standard deviation for consistency
      STDDEV(
        EXTRACT(DAYS FROM (
          r.transaction_date - LAG(r.transaction_date)
          OVER (PARTITION BY ri.product_normalized ORDER BY r.transaction_date)
        ))
      )::DECIMAL as frequency_stddev

    FROM receipts r
    JOIN receipt_items ri ON r.id = ri.receipt_id
    WHERE r.user_id = p_user_id
      AND r.transaction_date > CURRENT_DATE - INTERVAL '1 month' * p_lookback_months
    GROUP BY ri.product_normalized, ri.brand
    HAVING COUNT(*) >= p_min_purchases
  )
  SELECT
    pf.product_normalized,
    pf.brand,
    pf.typical_quantity,
    pf.preferred_store,
    pf.purchase_count,
    pf.last_purchased,
    pf.days_since,
    pf.avg_frequency_days,
    pf.frequency_stddev,

    -- Calculate probability of needing item
    CASE
      WHEN pf.avg_frequency_days IS NULL THEN 0.5
      WHEN pf.days_since > pf.avg_frequency_days * 1.5 THEN 0.95  -- Very overdue
      WHEN pf.days_since > pf.avg_frequency_days * 1.2 THEN 0.85  -- Overdue
      WHEN pf.days_since > pf.avg_frequency_days THEN 0.70         -- Due
      WHEN pf.days_since > pf.avg_frequency_days * 0.8 THEN 0.50  -- Coming due
      ELSE 0.30                                                     -- Not due yet
    END::DECIMAL as purchase_probability,

    -- Generate suggestion reason
    CASE
      WHEN pf.avg_frequency_days IS NULL THEN 'Frequently purchased item'
      WHEN pf.days_since > pf.avg_frequency_days * 1.5 THEN
        'You''re ' || (pf.days_since - pf.avg_frequency_days::INTEGER) || ' days overdue'
      WHEN pf.days_since > pf.avg_frequency_days THEN
        'Usually bought every ' || ROUND(pf.avg_frequency_days) || ' days'
      ELSE
        'Due in ' || (pf.avg_frequency_days::INTEGER - pf.days_since) || ' days'
    END as suggestion_reason

  FROM purchase_frequency pf
  WHERE pf.avg_frequency_days IS NOT NULL OR pf.purchase_count >= 5
  ORDER BY
    CASE
      WHEN pf.avg_frequency_days IS NULL THEN 0.5
      WHEN pf.days_since > pf.avg_frequency_days * 1.5 THEN 0.95
      WHEN pf.days_since > pf.avg_frequency_days * 1.2 THEN 0.85
      WHEN pf.days_since > pf.avg_frequency_days THEN 0.70
      WHEN pf.days_since > pf.avg_frequency_days * 0.8 THEN 0.50
      ELSE 0.30
    END DESC,
    pf.purchase_count DESC;
END;
$$;

-- Get best prices for a product across stores
CREATE OR REPLACE FUNCTION fn_get_best_prices(
  p_product_normalized VARCHAR(255),
  p_state VARCHAR(2),
  p_city VARCHAR(100) DEFAULT NULL,
  p_days_back INTEGER DEFAULT 30
)
RETURNS TABLE (
  merchant_normalized VARCHAR,
  avg_price INTEGER, -- Average price in minor units (cents)
  min_price INTEGER, -- Minimum price in minor units (cents)
  max_price INTEGER, -- Maximum price in minor units (cents)
  sample_count BIGINT,
  last_seen DATE,
  price_trend VARCHAR
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  WITH recent_prices AS (
    SELECT
      cp.merchant_normalized,
      cp.price,
      cp.scanned_date,
      LAG(cp.price) OVER (
        PARTITION BY cp.merchant_normalized
        ORDER BY cp.scanned_date
      ) as prev_price
    FROM community_prices cp
    WHERE
      cp.product_normalized = p_product_normalized AND
      cp.state = p_state AND
      (p_city IS NULL OR cp.city = p_city) AND
      cp.scanned_date > CURRENT_DATE - INTERVAL '1 day' * p_days_back AND
      cp.data_quality_score > 0.7
  )
  SELECT
    rp.merchant_normalized,
    AVG(rp.price)::INTEGER as avg_price,
    MIN(rp.price)::INTEGER as min_price,
    MAX(rp.price)::INTEGER as max_price,
    COUNT(*) as sample_count,
    MAX(rp.scanned_date) as last_seen,
    CASE
      WHEN AVG(rp.price) > AVG(rp.prev_price) THEN 'increasing'
      WHEN AVG(rp.price) < AVG(rp.prev_price) THEN 'decreasing'
      ELSE 'stable'
    END as price_trend
  FROM recent_prices rp
  GROUP BY rp.merchant_normalized
  HAVING COUNT(*) >= 3
  ORDER BY AVG(rp.price) ASC;
END;
$$;

-- Find alternative products with better prices
CREATE OR REPLACE FUNCTION fn_find_alternative_products(
  p_product_normalized VARCHAR(255),
  p_state VARCHAR(2),
  p_city VARCHAR(100) DEFAULT NULL,
  p_limit INTEGER DEFAULT 5
)
RETURNS TABLE (
  product_normalized VARCHAR,
  brand VARCHAR,
  avg_price INTEGER, -- Average price in minor units (cents)
  savings_percent DECIMAL,
  popularity_score BIGINT
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  WITH product_category AS (
    -- Find the category of the original product
    SELECT DISTINCT category
    FROM receipt_items
    WHERE product_normalized = p_product_normalized
    LIMIT 1
  ),
  alternatives AS (
    SELECT
      cp.product_normalized,
      cp.brand,
      AVG(cp.price)::INTEGER as avg_price,
      COUNT(DISTINCT cp.scanned_week) as popularity_score
    FROM community_prices cp
    WHERE
      cp.category = (SELECT category FROM product_category) AND
      cp.product_normalized != p_product_normalized AND
      cp.state = p_state AND
      (p_city IS NULL OR cp.city = p_city) AND
      cp.scanned_date > CURRENT_DATE - INTERVAL '30 days' AND
      cp.data_quality_score > 0.7
    GROUP BY cp.product_normalized, cp.brand
    HAVING COUNT(*) >= 5
  ),
  original_price AS (
    SELECT AVG(price)::INTEGER as orig_avg_price
    FROM community_prices
    WHERE
      product_normalized = p_product_normalized AND
      state = p_state AND
      (p_city IS NULL OR city = p_city) AND
      scanned_date > CURRENT_DATE - INTERVAL '30 days'
  )
  SELECT
    a.product_normalized,
    a.brand,
    a.avg_price,
    ((op.orig_avg_price - a.avg_price) / op.orig_avg_price * 100)::DECIMAL as savings_percent,
    a.popularity_score
  FROM alternatives a
  CROSS JOIN original_price op
  WHERE a.avg_price < op.orig_avg_price
  ORDER BY savings_percent DESC, popularity_score DESC
  LIMIT p_limit;
END;
$$;

-- Generate smart grocery list suggestions
CREATE OR REPLACE FUNCTION fn_generate_smart_suggestions(
  p_user_id UUID,
  p_probability_threshold DECIMAL DEFAULT 0.5
)
RETURNS TABLE (
  product_normalized VARCHAR,
  brand VARCHAR,
  typical_quantity DECIMAL,
  urgency_score DECIMAL,
  confidence_score DECIMAL,
  suggestion_reason TEXT,
  last_price INTEGER, -- Last price in minor units (cents)
  days_overdue INTEGER
)
LANGUAGE plpgsql
AS $$
BEGIN
  RETURN QUERY
  WITH patterns AS (
    SELECT * FROM analyze_purchase_patterns(p_user_id, 3, 6)
  ),
  price_data AS (
    SELECT
      ri.product_normalized,
      ri.price as last_price,
      ROW_NUMBER() OVER (
        PARTITION BY ri.product_normalized
        ORDER BY r.transaction_date DESC
      ) as rn
    FROM receipt_items ri
    JOIN receipts r ON ri.receipt_id = r.id
    WHERE r.user_id = p_user_id
  )
  SELECT
    p.product_normalized,
    p.brand,
    p.typical_quantity,
    -- Calculate urgency based on how overdue
    CASE
      WHEN p.days_since > p.avg_frequency_days * 1.5 THEN 1.0
      WHEN p.days_since > p.avg_frequency_days THEN 0.7
      ELSE 0.3
    END::DECIMAL as urgency_score,
    p.purchase_probability as confidence_score,
    p.suggestion_reason,
    pd.last_price,
    GREATEST(0, (p.days_since - p.avg_frequency_days::INTEGER)) as days_overdue
  FROM patterns p
  LEFT JOIN price_data pd ON
    p.product_normalized = pd.product_normalized AND pd.rn = 1
  WHERE p.purchase_probability >= p_probability_threshold
  ORDER BY
    CASE
      WHEN p.days_since > p.avg_frequency_days * 1.5 THEN 1.0
      WHEN p.days_since > p.avg_frequency_days THEN 0.7
      ELSE 0.3
    END DESC,
    p.purchase_probability DESC;
END;
$$;

-- ============================================================================
-- LEGAL COMPLIANCE FUNCTIONS
-- ============================================================================

-- Clean up old rate limit logs (older than 7 days)
CREATE OR REPLACE FUNCTION fn_cleanup_old_rate_limits()
RETURNS void AS $$
BEGIN
  DELETE FROM rate_limit_log
  WHERE created_at < CURRENT_TIMESTAMP - INTERVAL '7 days';
END;
$$ LANGUAGE plpgsql;

-- ============================================================================
-- USER MANAGEMENT FUNCTIONS
-- ============================================================================

-- Create a new user with settings and preferences
CREATE OR REPLACE FUNCTION fn_create_user(
  p_firebase_uid TEXT,
  p_email TEXT,
  p_display_name TEXT,
  p_provider TEXT,
  p_locale TEXT,
  p_photo_url TEXT,
  p_email_preferences TEXT,
  p_ai_preferences TEXT
)
RETURNS TABLE(p_user_id UUID) AS $$
DECLARE
  v_user_id UUID;
  v_email_prefs JSONB;
BEGIN
  -- Generate new user ID
  v_user_id := uuid_generate_v4();

  -- Insert user
  INSERT INTO users (
    id, firebase_uid, email, display_name, provider, locale, photo_url
  ) VALUES (
    v_user_id, p_firebase_uid, p_email, p_display_name, p_provider, p_locale, p_photo_url
  );

  -- Create user settings (with defaults)
  INSERT INTO user_settings (user_id)
  VALUES (v_user_id);

  -- Create email preferences if provided
  IF p_email_preferences IS NOT NULL THEN
    v_email_prefs := p_email_preferences::JSONB;
    INSERT INTO email_preferences (
      user_id, opt_out_all, opt_out_service_updates, opt_out_features
    ) VALUES (
      v_user_id,
      COALESCE((v_email_prefs->>'optOut')::BOOLEAN, false),
      COALESCE((v_email_prefs->>'svcUpdates')::BOOLEAN, false),
      COALESCE((v_email_prefs->>'features')::BOOLEAN, false)
    );
  END IF;

  -- Return the user ID
  RETURN QUERY SELECT v_user_id;
END;
$$ LANGUAGE plpgsql;