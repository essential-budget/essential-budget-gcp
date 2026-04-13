-- Migration: Protect plaid_data_present from being set back to false
--
-- plaid_data_present is a one-way flag: once set to true, it must never be
-- set back to false. This is critical for legal/compliance: even after a user
-- unsubscribes and Plaid connections are removed, we must know that the budget
-- contains data originating from Plaid to handle it per their data requirements.

-- Trigger function: prevents UPDATE from setting plaid_data_present = false
-- when it was previously true
CREATE OR REPLACE FUNCTION fn_protect_plaid_data_present()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.plaid_data_present = TRUE AND NEW.plaid_data_present = FALSE THEN
    -- Silently preserve the true value rather than raising an error,
    -- so bulk updates that happen to include this column don't fail
    NEW.plaid_data_present := TRUE;
  END IF;
  RETURN NEW;
END;
$$;

ALTER FUNCTION fn_protect_plaid_data_present() OWNER TO db_owner;

-- Attach trigger to budgets table
DROP TRIGGER IF EXISTS trigger_protect_plaid_data_present ON budgets;
CREATE TRIGGER trigger_protect_plaid_data_present
  BEFORE UPDATE ON budgets
  FOR EACH ROW
  EXECUTE FUNCTION fn_protect_plaid_data_present();

COMMENT ON FUNCTION fn_protect_plaid_data_present() IS 'Prevents plaid_data_present from being set back to false once true. Required for Plaid data compliance.';
COMMENT ON TRIGGER trigger_protect_plaid_data_present ON budgets IS 'Enforces one-way plaid_data_present flag for Plaid data compliance.';

-- Grant execute to db_app (trigger functions need this)
GRANT EXECUTE ON FUNCTION fn_protect_plaid_data_present() TO db_app;
