-- ============================================================================
-- CONVERT PROCEDURES TO FUNCTIONS FOR OPERATIONS THAT RETURN VALUES
-- ============================================================================
-- PostgreSQL stored procedures with OUT parameters need to be functions to return values
-- Note: sp_create_budget removed - logic moved to TypeScript (budget.repository.ts)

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

-- Note: sp_create_account removed - logic moved to TypeScript (account.repository.ts)
-- Note: sp_create_category removed - logic moved to TypeScript (category.repository.ts)
-- Note: sp_create_item removed - logic moved to TypeScript (item.repository.ts)