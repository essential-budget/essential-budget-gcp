-- Create advanced search and analysis functions

-- ==================== FULL-TEXT SEARCH FUNCTIONS ====================

-- Main receipt search function with ranking
CREATE OR REPLACE FUNCTION search_receipts(
  p_user_id VARCHAR(128),
  p_search_text TEXT,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  merchant VARCHAR,
  merchant_category VARCHAR,
  transaction_date DATE,
  total DECIMAL,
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
CREATE OR REPLACE FUNCTION search_receipt_items(
  p_user_id VARCHAR(128),
  p_product_search TEXT,
  p_limit INTEGER DEFAULT 50
)
RETURNS TABLE (
  receipt_id UUID,
  item_id UUID,
  product_name TEXT,
  brand VARCHAR,
  price DECIMAL,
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

-- ==================== PURCHASE PATTERN ANALYSIS ====================

-- Analyze purchase patterns for predictive suggestions
CREATE OR REPLACE FUNCTION analyze_purchase_patterns(
  p_user_id VARCHAR(128),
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

-- ==================== PRICE INTELLIGENCE FUNCTIONS ====================

-- Get best prices for a product across stores
CREATE OR REPLACE FUNCTION get_best_prices(
  p_product_normalized VARCHAR(255),
  p_state VARCHAR(2),
  p_city VARCHAR(100) DEFAULT NULL,
  p_days_back INTEGER DEFAULT 30
)
RETURNS TABLE (
  merchant_normalized VARCHAR,
  avg_price DECIMAL,
  min_price DECIMAL,
  max_price DECIMAL,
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
    AVG(rp.price)::DECIMAL as avg_price,
    MIN(rp.price)::DECIMAL as min_price,
    MAX(rp.price)::DECIMAL as max_price,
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
CREATE OR REPLACE FUNCTION find_alternative_products(
  p_product_normalized VARCHAR(255),
  p_state VARCHAR(2),
  p_city VARCHAR(100) DEFAULT NULL,
  p_limit INTEGER DEFAULT 5
)
RETURNS TABLE (
  product_normalized VARCHAR,
  brand VARCHAR,
  avg_price DECIMAL,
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
      AVG(cp.price)::DECIMAL as avg_price,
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
    SELECT AVG(price)::DECIMAL as orig_avg_price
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

-- ==================== GROCERY LIST OPTIMIZATION ====================

-- Generate smart grocery list suggestions
CREATE OR REPLACE FUNCTION generate_smart_suggestions(
  p_user_id VARCHAR(128),
  p_probability_threshold DECIMAL DEFAULT 0.5
)
RETURNS TABLE (
  product_normalized VARCHAR,
  brand VARCHAR,
  typical_quantity DECIMAL,
  urgency_score DECIMAL,
  confidence_score DECIMAL,
  suggestion_reason TEXT,
  last_price DECIMAL,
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

-- Create indexes on functions
CREATE INDEX IF NOT EXISTS idx_receipts_search_func 
  ON receipts(user_id, transaction_date DESC)
  WHERE search_vector IS NOT NULL;

-- Grant execute permissions (adjust as needed for your setup)
GRANT EXECUTE ON FUNCTION search_receipts TO PUBLIC;
GRANT EXECUTE ON FUNCTION search_receipt_items TO PUBLIC;
GRANT EXECUTE ON FUNCTION analyze_purchase_patterns TO PUBLIC;
GRANT EXECUTE ON FUNCTION get_best_prices TO PUBLIC;
GRANT EXECUTE ON FUNCTION find_alternative_products TO PUBLIC;
GRANT EXECUTE ON FUNCTION generate_smart_suggestions TO PUBLIC;