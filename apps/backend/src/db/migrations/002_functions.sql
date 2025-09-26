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

-- Function to get next sort order for a collection
CREATE OR REPLACE FUNCTION fn_get_next_sort_order(
  p_table_name TEXT,
  p_filter_column TEXT,
  p_filter_value UUID
) RETURNS INTEGER AS $$
DECLARE
  v_max_sort INTEGER;
BEGIN
  EXECUTE format(
    'SELECT COALESCE(MAX(sort_order), -1) + 1 FROM %I WHERE %I = $1',
    p_table_name, p_filter_column
  ) INTO v_max_sort USING p_filter_value;

  RETURN v_max_sort;
END;
$$ LANGUAGE plpgsql;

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
CREATE OR REPLACE FUNCTION fn_user_can_access_budget(
  p_user_id UUID,
  p_budget_id UUID,
  p_required_permission TEXT DEFAULT 'view'
) RETURNS BOOLEAN AS $$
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
        AND permission IN ('edit', 'admin')
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  ELSIF p_required_permission = 'admin' THEN
    SELECT EXISTS(
      SELECT 1 FROM budget_shares
      WHERE budget_id = p_budget_id
        AND shared_with_user_id = p_user_id
        AND permission = 'admin'
        AND accepted_at IS NOT NULL
        AND (expires_at IS NULL OR expires_at > NOW())
    ) INTO v_has_access;
  END IF;

  RETURN v_has_access;
END;
$$ LANGUAGE plpgsql;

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
) RETURNS DECIMAL(12, 2) AS $$
DECLARE
  v_balance DECIMAL(12, 2);
  v_transactions_sum DECIMAL(12, 2);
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

-- Function to format currency amount for display
CREATE OR REPLACE FUNCTION fn_format_currency(
  p_amount DECIMAL(12, 2),
  p_currency TEXT DEFAULT 'USD'
) RETURNS TEXT AS $$
BEGIN
  -- Simple formatting, can be enhanced with locale support
  IF p_currency = 'USD' THEN
    RETURN '$' || TO_CHAR(p_amount, 'FM999,999,990.00');
  ELSE
    RETURN p_currency || ' ' || TO_CHAR(p_amount, 'FM999,999,990.00');
  END IF;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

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