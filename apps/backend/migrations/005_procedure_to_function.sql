-- ============================================================================
-- CONVERT PROCEDURES TO FUNCTIONS FOR OPERATIONS THAT RETURN VALUES
-- ============================================================================
-- PostgreSQL stored procedures with OUT parameters need to be functions to return values

-- Drop existing procedure if exists
DROP PROCEDURE IF EXISTS sp_create_budget(UUID, TEXT, UUID, TEXT, BOOLEAN, BOOLEAN);

-- Create as function instead
CREATE OR REPLACE FUNCTION sp_create_budget(
  p_user_id UUID,
  p_name TEXT,
  p_currency TEXT DEFAULT 'USD',
  p_is_ai_generated BOOLEAN DEFAULT false,
  p_is_integrated_ai BOOLEAN DEFAULT false
) RETURNS TABLE(p_budget_id UUID)
LANGUAGE plpgsql
AS $$
DECLARE
  v_sort_order INTEGER;
  v_budget_id UUID;
BEGIN
  -- Get next sort order
  v_sort_order := fn_get_next_sort_order('budgets', 'user_id', p_user_id);

  -- Insert budget
  INSERT INTO budgets (
    user_id, name, currency, sort_order, is_ai_generated, is_integrated_ai
  ) VALUES (
    p_user_id, p_name, p_currency, v_sort_order, p_is_ai_generated, p_is_integrated_ai
  ) RETURNING id INTO v_budget_id;

  -- Update user's last selected budget
  UPDATE user_settings
  SET last_selected_budget_id = v_budget_id, updated_at = NOW()
  WHERE user_id = p_user_id;

  -- Return the budget ID
  RETURN QUERY SELECT v_budget_id AS p_budget_id;
END;
$$;

-- Convert sp_create_user to function
DROP PROCEDURE IF EXISTS sp_create_user(TEXT, TEXT, UUID, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB);

CREATE OR REPLACE FUNCTION sp_create_user(
  p_firebase_uid TEXT,
  p_email TEXT,
  p_display_name TEXT DEFAULT NULL,
  p_provider TEXT DEFAULT NULL,
  p_locale TEXT DEFAULT 'en-US',
  p_photo_url TEXT DEFAULT NULL,
  p_email_preferences JSONB DEFAULT NULL,
  p_ai_preferences JSONB DEFAULT NULL
) RETURNS TABLE(p_user_id UUID)
LANGUAGE plpgsql
AS $$
DECLARE
  v_user_id UUID;
  v_ai_enabled BOOLEAN;
  v_reasoning_level TEXT;
BEGIN
  -- Insert user
  INSERT INTO users (
    firebase_uid, email, display_name, provider, locale, photo_url, last_login
  ) VALUES (
    p_firebase_uid, p_email, p_display_name, p_provider, p_locale, p_photo_url, NOW()
  ) RETURNING id INTO v_user_id;

  -- Insert email preferences if provided
  IF p_email_preferences IS NOT NULL THEN
    INSERT INTO email_preferences (
      user_id, opt_out_all, opt_out_service_updates, opt_out_features
    ) VALUES (
      v_user_id,
      COALESCE((p_email_preferences->>'optOut')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'svcUpdates')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'features')::BOOLEAN, false)
    );
  END IF;

  -- Extract ai settings from ai_preferences if provided
  IF p_ai_preferences IS NOT NULL THEN
    v_ai_enabled := COALESCE((p_ai_preferences->>'aiEnabled')::BOOLEAN, true);
    v_reasoning_level := COALESCE(p_ai_preferences->>'reasoningLevel', 'low');
  ELSE
    v_ai_enabled := true;
    v_reasoning_level := 'low';
  END IF;

  -- Insert user settings with AI preferences
  INSERT INTO user_settings (user_id, planner_header_type, ai_enabled, ai_reasoning_level)
  VALUES (v_user_id, 0, v_ai_enabled, v_reasoning_level);

  -- Return the user ID
  RETURN QUERY SELECT v_user_id AS p_user_id;
END;
$$;

-- Convert account creation to function
DROP PROCEDURE IF EXISTS sp_create_account(UUID, UUID, TEXT, UUID);

CREATE OR REPLACE FUNCTION sp_create_account(
  p_budget_id UUID,
  p_user_id UUID,
  p_name TEXT,
  p_balance INTEGER DEFAULT 0,
  p_description TEXT DEFAULT NULL
) RETURNS TABLE(p_account_id UUID)
LANGUAGE plpgsql
AS $$
DECLARE
  v_sort_order INTEGER;
  v_account_id UUID;
BEGIN
  -- Verify user has access to budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  -- Get next sort order
  v_sort_order := fn_get_next_sort_order('accounts', 'budget_id', p_budget_id);

  -- Insert account
  INSERT INTO accounts (
    budget_id, name, description, balance, sort_order
  ) VALUES (
    p_budget_id, p_name, p_description, p_balance, v_sort_order
  ) RETURNING id INTO v_account_id;

  -- Return the account ID
  RETURN QUERY SELECT v_account_id AS p_account_id;
END;
$$;

-- Convert category creation to function
DROP PROCEDURE IF EXISTS sp_create_category(UUID, UUID, TEXT, UUID);

CREATE OR REPLACE FUNCTION sp_create_category(
  p_budget_id UUID,
  p_user_id UUID,
  p_name TEXT,
  p_type CHAR(1) DEFAULT 'E'
) RETURNS TABLE(p_category_id UUID)
LANGUAGE plpgsql
AS $$
DECLARE
  v_sort_order INTEGER;
  v_category_id UUID;
BEGIN
  -- Verify user has access to budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  -- Get next sort order
  v_sort_order := fn_get_next_sort_order('categories', 'budget_id', p_budget_id);

  -- Insert category
  INSERT INTO categories (
    budget_id, name, type, sort_order
  ) VALUES (
    p_budget_id, p_name, p_type, v_sort_order
  ) RETURNING id INTO v_category_id;

  -- Return the category ID
  RETURN QUERY SELECT v_category_id AS p_category_id;
END;
$$;

-- Convert item creation to function
DROP PROCEDURE IF EXISTS sp_create_item(UUID, UUID, UUID, UUID, TEXT, UUID);

CREATE OR REPLACE FUNCTION sp_create_item(
  p_budget_id UUID,
  p_user_id UUID,
  p_account_id UUID,
  p_category_id UUID,
  p_name TEXT,
  p_description TEXT DEFAULT NULL
) RETURNS TABLE(p_item_id UUID)
LANGUAGE plpgsql
AS $$
DECLARE
  v_sort_order INTEGER;
  v_item_id UUID;
BEGIN
  -- Verify user has access to budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'Access denied';
  END IF;

  -- Get next sort order
  v_sort_order := fn_get_next_sort_order('items', 'budget_id', p_budget_id);

  -- Insert item
  INSERT INTO items (
    budget_id, account_id, category_id, name, description, sort_order
  ) VALUES (
    p_budget_id, p_account_id, p_category_id, p_name, p_description, v_sort_order
  ) RETURNING id INTO v_item_id;

  -- Return the item ID
  RETURN QUERY SELECT v_item_id AS p_item_id;
END;
$$;