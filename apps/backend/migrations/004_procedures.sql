-- ============================================================================
-- STORED PROCEDURES FOR WRITE OPERATIONS
-- ============================================================================
-- These procedures handle complex write operations with business logic.
-- They accept frontend field names as parameters and handle all related updates.

-- ============================================================================
-- USER PROCEDURES
-- ============================================================================

-- Create user with all preferences
CREATE OR REPLACE PROCEDURE sp_create_user(
  p_firebase_uid TEXT,
  p_email TEXT,
  OUT p_user_id UUID,
  p_display_name TEXT DEFAULT NULL,
  p_provider TEXT DEFAULT NULL,
  p_locale TEXT DEFAULT 'en-US',
  p_photo_url TEXT DEFAULT NULL,
  p_email_preferences JSONB DEFAULT NULL,
  p_ai_preferences JSONB DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_ai_enabled BOOLEAN;
  v_reasoning_level TEXT;
BEGIN
  -- Insert user (WITHOUT last_login - that's only set on login, not signup)
  INSERT INTO users (
    firebase_uid, email, display_name, provider, locale, photo_url
  ) VALUES (
    p_firebase_uid, p_email, p_display_name, p_provider, p_locale, p_photo_url
  ) RETURNING id INTO p_user_id;

  -- Insert email preferences if provided
  IF p_email_preferences IS NOT NULL THEN
    INSERT INTO email_preferences (
      user_id, opt_out_all, opt_out_service_updates, opt_out_features
    ) VALUES (
      p_user_id,
      COALESCE((p_email_preferences->>'optOut')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'svcUpdates')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'features')::BOOLEAN, false)
    );
  ELSE
    -- Create default email preferences if not provided
    INSERT INTO email_preferences (user_id, opt_out_all, opt_out_service_updates, opt_out_features)
    VALUES (p_user_id, false, false, false);
  END IF;

  -- Extract ai settings from ai_preferences if provided
  IF p_ai_preferences IS NOT NULL THEN
    v_ai_enabled := COALESCE((p_ai_preferences->>'aiEnabled')::BOOLEAN, true);
    v_reasoning_level := COALESCE(p_ai_preferences->>'reasoningLevel', 'low');
  ELSE
    v_ai_enabled := true;
    v_reasoning_level := 'low';
  END IF;

  -- Create default user settings with ai preferences
  INSERT INTO user_settings (user_id, planner_header_type, ai_enabled, ai_reasoning_level, use_integrated_ai)
  VALUES (p_user_id, 0, v_ai_enabled, v_reasoning_level, true);
END;
$$;

-- Update user and preferences
CREATE OR REPLACE PROCEDURE sp_update_user(
  p_user_id UUID,
  p_display_name TEXT DEFAULT NULL,
  p_locale TEXT DEFAULT NULL,
  p_email_preferences JSONB DEFAULT NULL,
  p_ai_preferences JSONB DEFAULT NULL,
  p_settings TEXT DEFAULT NULL  -- TEXT because repository passes JSON.stringify() result
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_ai_enabled BOOLEAN;
  v_reasoning_level TEXT;
  v_settings JSONB;
BEGIN
  -- Update user fields if provided
  IF p_display_name IS NOT NULL OR p_locale IS NOT NULL THEN
    UPDATE users
    SET
      display_name = COALESCE(p_display_name, display_name),
      locale = COALESCE(p_locale, locale),
      updated_at = NOW()
    WHERE id = p_user_id;
  END IF;

  -- Update email preferences
  IF p_email_preferences IS NOT NULL THEN
    INSERT INTO email_preferences (
      user_id, opt_out_all, opt_out_service_updates, opt_out_features
    ) VALUES (
      p_user_id,
      COALESCE((p_email_preferences->>'optOut')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'svcUpdates')::BOOLEAN, false),
      COALESCE((p_email_preferences->>'features')::BOOLEAN, false)
    )
    ON CONFLICT (user_id) DO UPDATE SET
      opt_out_all = EXCLUDED.opt_out_all,
      opt_out_service_updates = EXCLUDED.opt_out_service_updates,
      opt_out_features = EXCLUDED.opt_out_features,
      updated_at = NOW();
  END IF;

  -- Extract ai settings from ai_preferences if provided (for backwards compatibility)
  IF p_ai_preferences IS NOT NULL THEN
    v_ai_enabled := COALESCE((p_ai_preferences->>'aiEnabled')::BOOLEAN, true);
    v_reasoning_level := COALESCE(p_ai_preferences->>'reasoningLevel', 'low');

    -- Update or insert user_settings with ai preferences
    INSERT INTO user_settings (user_id, ai_enabled, ai_reasoning_level)
    VALUES (p_user_id, v_ai_enabled, v_reasoning_level)
    ON CONFLICT (user_id) DO UPDATE SET
      ai_enabled = EXCLUDED.ai_enabled,
      ai_reasoning_level = EXCLUDED.ai_reasoning_level,
      updated_at = NOW();
  END IF;

  -- Update settings (partial updates supported)
  IF p_settings IS NOT NULL THEN
    -- Cast TEXT to JSONB
    v_settings := p_settings::JSONB;

    INSERT INTO user_settings (
      user_id, last_selected_budget_id, planner_header_type, ai_enabled, ai_reasoning_level, use_integrated_ai
    ) VALUES (
      p_user_id,
      (v_settings->>'bgt')::UUID,
      (v_settings->>'plnHd')::INTEGER,
      (v_settings->>'aiEnabled')::BOOLEAN,
      v_settings->>'aiReasoningLevel',
      (v_settings->>'useIntegratedAI')::BOOLEAN
    )
    ON CONFLICT (user_id) DO UPDATE SET
      last_selected_budget_id = COALESCE(EXCLUDED.last_selected_budget_id, user_settings.last_selected_budget_id),
      planner_header_type = COALESCE(EXCLUDED.planner_header_type, user_settings.planner_header_type),
      ai_enabled = COALESCE(EXCLUDED.ai_enabled, user_settings.ai_enabled),
      ai_reasoning_level = COALESCE(EXCLUDED.ai_reasoning_level, user_settings.ai_reasoning_level),
      use_integrated_ai = COALESCE(EXCLUDED.use_integrated_ai, user_settings.use_integrated_ai),
      updated_at = NOW();
  END IF;
END;
$$;

-- Update user login timestamp and provider (called on each login)
-- Only updates: last_login, display_name (if changed), provider
CREATE OR REPLACE PROCEDURE sp_update_user_login(
  p_user_id UUID,
  p_display_name TEXT DEFAULT NULL,
  p_provider TEXT DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE users
  SET
    last_login = NOW(),
    display_name = COALESCE(p_display_name, display_name),
    provider = COALESCE(p_provider, provider),
    updated_at = NOW()
  WHERE id = p_user_id;
END;
$$;

-- Delete user (hard delete with cascading)
CREATE OR REPLACE PROCEDURE sp_delete_user(
  p_user_id UUID
)
LANGUAGE plpgsql
AS $$
BEGIN
  -- Hard delete (cascades to all related data via ON DELETE CASCADE)
  DELETE FROM users
  WHERE id = p_user_id;
END;
$$;

-- ============================================================================
-- BUDGET PROCEDURES
-- ============================================================================

-- Create budget
CREATE OR REPLACE PROCEDURE sp_create_budget(
  p_user_id UUID,
  p_name TEXT,
  OUT p_budget_id UUID,
  p_currency TEXT DEFAULT 'USD',
  p_is_ai_generated BOOLEAN DEFAULT false,
  p_is_integrated_ai BOOLEAN DEFAULT false
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_sort_order INTEGER;
BEGIN
  -- Get next sort order
  v_sort_order := fn_get_next_sort_order('budgets', 'user_id', p_user_id);

  -- Insert budget
  INSERT INTO budgets (
    user_id, name, currency, sort_order, is_ai_generated, is_integrated_ai
  ) VALUES (
    p_user_id, p_name, p_currency, v_sort_order, p_is_ai_generated, p_is_integrated_ai
  ) RETURNING id INTO p_budget_id;

  -- Update user's last selected budget
  UPDATE user_settings
  SET last_selected_budget_id = p_budget_id, updated_at = NOW()
  WHERE user_id = p_user_id;
END;
$$;

-- Update budget
CREATE OR REPLACE PROCEDURE sp_update_budget(
  p_user_id UUID,
  p_budget_id UUID,
  p_name TEXT DEFAULT NULL,
  p_currency TEXT DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
BEGIN
  -- Verify user owns the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Update budget
  UPDATE budgets
  SET
    name = COALESCE(p_name, name),
    currency = COALESCE(p_currency, currency),
    updated_at = NOW()
  WHERE id = p_budget_id;
END;
$$;

-- Delete budget (hard delete with cascading)
CREATE OR REPLACE PROCEDURE sp_delete_budget(
  p_user_id UUID,
  p_budget_id UUID
)
LANGUAGE plpgsql
AS $$
BEGIN
  -- Verify user owns the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'admin') THEN
    RAISE EXCEPTION 'User does not have permission to delete this budget';
  END IF;

  -- Hard delete (cascades to all related data via ON DELETE CASCADE)
  DELETE FROM budgets
  WHERE id = p_budget_id;
END;
$$;

-- Reorder budgets
CREATE OR REPLACE PROCEDURE sp_reorder_budgets(
  p_user_id UUID,
  p_budget_ids UUID[]
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_budget_id UUID;
  v_index INTEGER := 0;
BEGIN
  FOREACH v_budget_id IN ARRAY p_budget_ids
  LOOP
    UPDATE budgets
    SET sort_order = v_index, updated_at = NOW()
    WHERE id = v_budget_id AND user_id = p_user_id;

    v_index := v_index + 1;
  END LOOP;
END;
$$;

-- ============================================================================
-- ACCOUNT PROCEDURES
-- ============================================================================

-- Create account
CREATE OR REPLACE PROCEDURE sp_create_account(
  p_user_id UUID,
  p_budget_id UUID,
  p_name TEXT,
  OUT p_account_id UUID,
  p_description TEXT DEFAULT NULL,
  p_balance INTEGER DEFAULT 0, -- Amount in minor units (cents)
  p_foreground_color TEXT DEFAULT NULL,
  p_background_color TEXT DEFAULT NULL,
  p_icon_name TEXT DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_sort_order INTEGER;
BEGIN
  -- Verify user can edit the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Get next sort order
  v_sort_order := fn_get_next_sort_order('accounts', 'budget_id', p_budget_id);

  -- Insert account
  INSERT INTO accounts (
    budget_id, name, description, balance, foreground_color,
    background_color, icon_name, sort_order
  ) VALUES (
    p_budget_id, p_name, p_description, p_balance, p_foreground_color,
    p_background_color, p_icon_name, v_sort_order
  ) RETURNING id INTO p_account_id;
END;
$$;

-- ============================================================================
-- CATEGORY PROCEDURES
-- ============================================================================

-- Create category
CREATE OR REPLACE PROCEDURE sp_create_category(
  p_user_id UUID,
  p_budget_id UUID,
  p_type CHAR(1),
  p_name TEXT,
  OUT p_category_id UUID,
  p_description TEXT DEFAULT NULL,
  p_parent_id UUID DEFAULT NULL,
  p_icon_name TEXT DEFAULT NULL,
  p_foreground_color TEXT DEFAULT NULL,
  p_background_color TEXT DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_sort_order INTEGER;
BEGIN
  -- Verify user can edit the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Get next sort order
  v_sort_order := fn_get_next_sort_order('categories', 'budget_id', p_budget_id);

  -- Insert category
  INSERT INTO categories (
    budget_id, parent_id, type, name, description,
    icon_name, foreground_color, background_color, sort_order
  ) VALUES (
    p_budget_id, p_parent_id, p_type, p_name, p_description,
    p_icon_name, p_foreground_color, p_background_color, v_sort_order
  ) RETURNING id INTO p_category_id;
END;
$$;

-- ============================================================================
-- ITEM PROCEDURES
-- ============================================================================

-- Create item with schedules
CREATE OR REPLACE PROCEDURE sp_create_item_with_schedules(
  p_user_id UUID,
  p_budget_id UUID,
  p_name TEXT,
  p_account_id UUID,
  p_category_id UUID,
  OUT p_item_id UUID,
  p_description TEXT DEFAULT NULL,
  p_bank_description TEXT DEFAULT NULL,
  p_track_actuals BOOLEAN DEFAULT false,
  p_auto_pay BOOLEAN DEFAULT false,
  p_schedules JSONB DEFAULT '[]'::JSONB
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_sort_order INTEGER;
  v_schedule JSONB;
  v_schedule_id UUID;
  v_day INTEGER;
BEGIN
  -- Verify user can edit the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Verify account belongs to budget
  IF NOT fn_validate_account_budget(p_account_id, p_budget_id) THEN
    RAISE EXCEPTION 'Account does not belong to this budget';
  END IF;

  -- Verify category belongs to budget
  IF NOT fn_validate_category_budget(p_category_id, p_budget_id) THEN
    RAISE EXCEPTION 'Category does not belong to this budget';
  END IF;

  -- Get next sort order
  v_sort_order := fn_get_next_sort_order('items', 'budget_id', p_budget_id);

  -- Insert item
  INSERT INTO items (
    budget_id, account_id, category_id, name, description,
    bank_description, track_actuals, auto_pay, sort_order
  ) VALUES (
    p_budget_id, p_account_id, p_category_id, p_name, p_description,
    p_bank_description, p_track_actuals, p_auto_pay, v_sort_order
  ) RETURNING id INTO p_item_id;

  -- Insert schedules
  FOR v_schedule IN SELECT * FROM jsonb_array_elements(p_schedules)
  LOOP
    INSERT INTO schedules (
      item_id, amount, is_repeating, is_weekly, interval_every,
      one_time_date, start_date, has_end, end_date
    ) VALUES (
      p_item_id,
      (v_schedule->>'amt')::INTEGER,
      COALESCE((v_schedule->>'rep')::BOOLEAN, false),
      COALESCE((v_schedule->>'weekly')::BOOLEAN, false),
      (v_schedule->>'evy')::INTEGER,
      (v_schedule->>'on')::DATE,
      (v_schedule->>'beg')::DATE,
      COALESCE((v_schedule->>'hasEnd')::BOOLEAN, false),
      (v_schedule->>'end')::DATE
    ) RETURNING id INTO v_schedule_id;

    -- Insert monthly dates if present
    IF v_schedule->'dts' IS NOT NULL THEN
      FOR v_day IN SELECT * FROM jsonb_array_elements_text(v_schedule->'dts')
      LOOP
        INSERT INTO schedule_monthly_dates (schedule_id, day_of_month)
        VALUES (v_schedule_id, v_day::INTEGER);
      END LOOP;
    END IF;

    -- Insert weekdays if present
    IF v_schedule->'dys' IS NOT NULL THEN
      FOR v_day IN SELECT * FROM jsonb_array_elements_text(v_schedule->'dys')
      LOOP
        INSERT INTO schedule_weekdays (schedule_id, day_of_week)
        VALUES (v_schedule_id, v_day::INTEGER);
      END LOOP;
    END IF;
  END LOOP;
END;
$$;

-- Update item
CREATE OR REPLACE PROCEDURE sp_update_item(
  p_user_id UUID,
  p_item_id UUID,
  p_name TEXT DEFAULT NULL,
  p_description TEXT DEFAULT NULL,
  p_account_id UUID DEFAULT NULL,
  p_category_id UUID DEFAULT NULL,
  p_bank_description TEXT DEFAULT NULL,
  p_track_actuals BOOLEAN DEFAULT NULL,
  p_auto_pay BOOLEAN DEFAULT NULL,
  p_deleted_positions INTEGER[] DEFAULT NULL,
  p_resolved_positions INTEGER[] DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_budget_id UUID;
  v_pos INTEGER;
BEGIN
  -- Get budget ID from item
  SELECT budget_id INTO v_budget_id FROM items WHERE id = p_item_id;

  -- Verify user can edit the budget
  IF NOT fn_user_can_access_budget(p_user_id, v_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this item';
  END IF;

  -- Verify account if changing
  IF p_account_id IS NOT NULL AND NOT fn_validate_account_budget(p_account_id, v_budget_id) THEN
    RAISE EXCEPTION 'Account does not belong to this budget';
  END IF;

  -- Verify category if changing
  IF p_category_id IS NOT NULL AND NOT fn_validate_category_budget(p_category_id, v_budget_id) THEN
    RAISE EXCEPTION 'Category does not belong to this budget';
  END IF;

  -- Update item
  UPDATE items
  SET
    name = COALESCE(p_name, name),
    description = COALESCE(p_description, description),
    account_id = COALESCE(p_account_id, account_id),
    category_id = COALESCE(p_category_id, category_id),
    bank_description = COALESCE(p_bank_description, bank_description),
    track_actuals = COALESCE(p_track_actuals, track_actuals),
    auto_pay = COALESCE(p_auto_pay, auto_pay),
    updated_at = NOW()
  WHERE id = p_item_id;

  -- Update deleted positions
  IF p_deleted_positions IS NOT NULL THEN
    -- Clear existing
    DELETE FROM item_deleted_positions WHERE item_id = p_item_id;

    -- Insert new
    FOREACH v_pos IN ARRAY p_deleted_positions
    LOOP
      INSERT INTO item_deleted_positions (item_id, position)
      VALUES (p_item_id, v_pos)
      ON CONFLICT DO NOTHING;
    END LOOP;
  END IF;

  -- Update resolved positions
  IF p_resolved_positions IS NOT NULL THEN
    -- Clear existing
    DELETE FROM item_resolved_positions WHERE item_id = p_item_id;

    -- Insert new
    FOREACH v_pos IN ARRAY p_resolved_positions
    LOOP
      INSERT INTO item_resolved_positions (item_id, position)
      VALUES (p_item_id, v_pos)
      ON CONFLICT DO NOTHING;
    END LOOP;
  END IF;
END;
$$;

-- ============================================================================
-- ITEM EVENT CHANGE PROCEDURES
-- ============================================================================

-- Create or update item event change
CREATE OR REPLACE PROCEDURE sp_upsert_item_event_change(
  p_user_id UUID,
  p_budget_id UUID,
  p_item_id UUID,
  p_position INTEGER,
  p_change_data JSONB,
  OUT p_change_id UUID
)
LANGUAGE plpgsql
AS $$
BEGIN
  -- Verify user can edit the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Insert or update change
  INSERT INTO item_event_changes (
    budget_id, item_id, position,
    name, description, category_id, account_id,
    sort_order, amount, status, pay_on_date, paid_date
  ) VALUES (
    p_budget_id, p_item_id, p_position,
    p_change_data->>'nm',
    p_change_data->>'des',
    (p_change_data->>'cat')::UUID,
    (p_change_data->>'act')::UUID,
    (p_change_data->>'sort')::INTEGER,
    (p_change_data->>'amt')::INTEGER,
    p_change_data->>'sts',
    (p_change_data->>'payOn')::DATE,
    (p_change_data->>'pdOn')::DATE
  )
  ON CONFLICT (item_id, position) DO UPDATE SET
    name = EXCLUDED.name,
    description = EXCLUDED.description,
    category_id = EXCLUDED.category_id,
    account_id = EXCLUDED.account_id,
    sort_order = EXCLUDED.sort_order,
    amount = EXCLUDED.amount,
    status = EXCLUDED.status,
    pay_on_date = EXCLUDED.pay_on_date,
    paid_date = EXCLUDED.paid_date,
    updated_at = NOW()
  RETURNING id INTO p_change_id;

  -- Handle transactions if present
  IF p_change_data->'txs' IS NOT NULL THEN
    -- Clear existing transactions
    DELETE FROM transactions WHERE item_event_change_id = p_change_id;

    -- Insert new transactions
    INSERT INTO transactions (item_event_change_id, amount, date, description)
    SELECT
      p_change_id,
      (tx->>'amount')::INTEGER,
      (tx->>'date')::DATE,
      tx->>'description'
    FROM jsonb_array_elements(p_change_data->'txs') AS tx;
  END IF;
END;
$$;

-- ============================================================================
-- HISTORY PROCEDURES
-- ============================================================================

-- Resolve or delete item event
CREATE OR REPLACE PROCEDURE sp_resolve_or_delete_item_event(
  p_user_id UUID,
  p_budget_id UUID,
  p_item_id UUID,
  p_position INTEGER,
  p_status CHAR(1), -- 'R' for resolved, 'D' for deleted
  OUT p_history_id UUID,
  p_resolution_date DATE DEFAULT CURRENT_DATE
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_item RECORD;
  v_change RECORD;
  v_category RECORD;
  v_account RECORD;
  v_actual_amount INTEGER; -- Amount in minor units (cents)
  v_budgeted_amount INTEGER; -- Amount in minor units (cents)
  v_search_terms TEXT[];
BEGIN
  -- Verify user can edit the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Get item data
  SELECT * INTO v_item FROM items WHERE id = p_item_id;

  -- Get category data
  SELECT * INTO v_category FROM categories WHERE id = v_item.category_id;

  -- Get account data
  SELECT * INTO v_account FROM accounts WHERE id = v_item.account_id;

  -- Get schedule amount (budgeted amount)
  SELECT SUM(amount) INTO v_budgeted_amount
  FROM schedules WHERE item_id = p_item_id;

  -- Check if there's a change record
  SELECT * INTO v_change FROM item_event_changes
  WHERE item_id = p_item_id AND position = p_position;

  IF v_change.id IS NOT NULL THEN
    -- Mark change as in history
    UPDATE item_event_changes
    SET is_in_history = true, updated_at = NOW()
    WHERE id = v_change.id;

    -- Use change data if available
    v_actual_amount := COALESCE(v_change.amount, v_budgeted_amount);

    -- If there are transactions, use their total
    SELECT COALESCE(SUM(amount), v_actual_amount) INTO v_actual_amount
    FROM transactions WHERE item_event_change_id = v_change.id;
  ELSE
    v_actual_amount := v_budgeted_amount;
  END IF;

  -- Create history record
  INSERT INTO history (
    budget_id, item_id, position, status, date, due_date,
    name, description, amount, budgeted_amount, paid_date,
    account_id, account_name,
    category_id, category_type, category_name,
    foreground_color, background_color, icon_name,
    item_hash, account_hash, category_hash
  ) VALUES (
    p_budget_id, p_item_id, p_position, p_status, p_resolution_date,
    COALESCE(v_change.pay_on_date, CURRENT_DATE),
    COALESCE(v_change.name, v_item.name),
    COALESCE(v_change.description, v_item.description),
    v_actual_amount, v_budgeted_amount,
    v_change.paid_date,
    COALESCE(v_change.account_id, v_account.id), v_account.name,
    COALESCE(v_change.category_id, v_category.id), v_category.type, v_category.name,
    v_category.foreground_color, v_category.background_color, v_category.icon_name,
    fn_generate_entity_hash(v_item::TEXT),
    fn_generate_entity_hash(v_account::TEXT),
    fn_generate_entity_hash(v_category::TEXT)
  ) RETURNING id INTO p_history_id;

  -- Update item's deleted or resolved positions
  IF p_status = 'D' THEN
    INSERT INTO item_deleted_positions (item_id, position)
    VALUES (p_item_id, p_position)
    ON CONFLICT DO NOTHING;
  ELSIF p_status = 'R' THEN
    INSERT INTO item_resolved_positions (item_id, position)
    VALUES (p_item_id, p_position)
    ON CONFLICT DO NOTHING;
  END IF;

  -- Update account balance if resolved (paid)
  IF p_status = 'R' THEN
    IF v_category.type = 'I' THEN
      -- Income increases balance
      UPDATE accounts
      SET balance = balance + v_actual_amount, updated_at = NOW()
      WHERE id = COALESCE(v_change.account_id, v_account.id);
    ELSIF v_category.type = 'E' THEN
      -- Expense decreases balance
      UPDATE accounts
      SET balance = balance - v_actual_amount, updated_at = NOW()
      WHERE id = COALESCE(v_change.account_id, v_account.id);
    END IF;
  END IF;
END;
$$;

-- Undo history item
CREATE OR REPLACE PROCEDURE sp_undo_history_item(
  p_user_id UUID,
  p_history_id UUID
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_history RECORD;
  v_change_id UUID;
BEGIN
  -- Get history record
  SELECT * INTO v_history FROM history WHERE id = p_history_id;

  IF v_history.id IS NULL THEN
    RAISE EXCEPTION 'History record not found';
  END IF;

  -- Verify user can edit the budget
  IF NOT fn_user_can_access_budget(p_user_id, v_history.budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Find and unmark the change from history
  SELECT id INTO v_change_id
  FROM item_event_changes
  WHERE item_id = v_history.item_id
    AND position = v_history.position
    AND is_in_history = true;

  IF v_change_id IS NOT NULL THEN
    UPDATE item_event_changes
    SET is_in_history = false, updated_at = NOW()
    WHERE id = v_change_id;
  END IF;

  -- Remove from deleted/resolved positions
  IF v_history.status = 'D' THEN
    DELETE FROM item_deleted_positions
    WHERE item_id = v_history.item_id AND position = v_history.position;
  ELSIF v_history.status = 'R' THEN
    DELETE FROM item_resolved_positions
    WHERE item_id = v_history.item_id AND position = v_history.position;

    -- Reverse balance changes
    IF v_history.category_type = 'I' THEN
      -- Undo income (decrease balance)
      UPDATE accounts
      SET balance = balance - v_history.amount, updated_at = NOW()
      WHERE id = v_history.account_id;
    ELSIF v_history.category_type = 'E' THEN
      -- Undo expense (increase balance)
      UPDATE accounts
      SET balance = balance + v_history.amount, updated_at = NOW()
      WHERE id = v_history.account_id;
    END IF;
  END IF;

  -- Delete history record
  DELETE FROM history WHERE id = p_history_id;
END;
$$;

-- ============================================================================
-- BATCH UPDATE PROCEDURES
-- ============================================================================

-- Update all account references when deleting an account
CREATE OR REPLACE PROCEDURE sp_update_account_references(
  p_user_id UUID,
  p_old_account_id UUID,
  p_new_account_id UUID DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_budget_id UUID;
BEGIN
  -- Get budget ID from old account
  SELECT budget_id INTO v_budget_id FROM accounts WHERE id = p_old_account_id;

  -- Verify user can edit the budget
  IF NOT fn_user_can_access_budget(p_user_id, v_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Update items
  IF p_new_account_id IS NOT NULL THEN
    UPDATE items
    SET account_id = p_new_account_id, updated_at = NOW()
    WHERE account_id = p_old_account_id;

    UPDATE item_event_changes
    SET account_id = p_new_account_id, updated_at = NOW()
    WHERE account_id = p_old_account_id;
  END IF;
END;
$$;

-- Update all category references when deleting a category
CREATE OR REPLACE PROCEDURE sp_update_category_references(
  p_user_id UUID,
  p_old_category_id UUID,
  p_new_category_id UUID DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_budget_id UUID;
BEGIN
  -- Get budget ID from old category
  SELECT budget_id INTO v_budget_id FROM categories WHERE id = p_old_category_id;

  -- Verify user can edit the budget
  IF NOT fn_user_can_access_budget(p_user_id, v_budget_id, 'edit') THEN
    RAISE EXCEPTION 'User does not have permission to edit this budget';
  END IF;

  -- Update items
  IF p_new_category_id IS NOT NULL THEN
    UPDATE items
    SET category_id = p_new_category_id, updated_at = NOW()
    WHERE category_id = p_old_category_id;

    UPDATE item_event_changes
    SET category_id = p_new_category_id, updated_at = NOW()
    WHERE category_id = p_old_category_id;

    -- Update parent references
    UPDATE categories
    SET parent_id = p_new_category_id, updated_at = NOW()
    WHERE parent_id = p_old_category_id;
  ELSE
    -- If no new category, remove parent references
    UPDATE categories
    SET parent_id = NULL, updated_at = NOW()
    WHERE parent_id = p_old_category_id;
  END IF;
END;
$$;

-- ============================================================================
-- SHARING PROCEDURES
-- ============================================================================

-- Share budget with another user
CREATE OR REPLACE PROCEDURE sp_share_budget(
  p_user_id UUID,
  p_budget_id UUID,
  p_share_with_email TEXT,
  OUT p_share_id UUID,
  p_permission TEXT DEFAULT 'view',
  p_expires_in_days INTEGER DEFAULT NULL
)
LANGUAGE plpgsql
AS $$
DECLARE
  v_share_with_user_id UUID;
  v_expires_at TIMESTAMPTZ;
BEGIN
  -- Verify user owns the budget
  IF NOT fn_user_can_access_budget(p_user_id, p_budget_id, 'admin') THEN
    RAISE EXCEPTION 'User does not have permission to share this budget';
  END IF;

  -- Find user by email
  SELECT id INTO v_share_with_user_id
  FROM users WHERE email = p_share_with_email;

  -- Calculate expiration
  IF p_expires_in_days IS NOT NULL THEN
    v_expires_at := NOW() + (p_expires_in_days || ' days')::INTERVAL;
  END IF;

  -- Create share
  INSERT INTO budget_shares (
    budget_id, shared_by_user_id, shared_with_email,
    shared_with_user_id, permission, expires_at
  ) VALUES (
    p_budget_id, p_user_id, p_share_with_email,
    v_share_with_user_id, p_permission, v_expires_at
  ) RETURNING id INTO p_share_id;
END;
$$;

-- Accept budget share
CREATE OR REPLACE PROCEDURE sp_accept_budget_share(
  p_user_id UUID,
  p_share_id UUID
)
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE budget_shares
  SET
    shared_with_user_id = p_user_id,
    accepted_at = NOW()
  WHERE id = p_share_id
    AND shared_with_email = (SELECT email FROM users WHERE id = p_user_id);
END;
$$;