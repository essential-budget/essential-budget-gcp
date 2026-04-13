-- Migration: Add beta_features column for feature flag system
-- This allows enabling features for specific users before general rollout

-- Add beta_features column to users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS beta_features text[] DEFAULT '{}';

-- Add index for checking if a user has a specific beta feature
CREATE INDEX IF NOT EXISTS idx_users_beta_features ON users USING GIN (beta_features);

-- Update v_users view to include beta_features
CREATE OR REPLACE VIEW public.v_users AS
SELECT id,
    firebase_uid,
    email AS eml,
    username AS un,
    provider AS prv,
    locale AS loc,
    profile_visible AS vis,
    budgets_visible AS "visBudgets",
    themes_visible AS "visThemes",
    icon_sets_visible AS "visIconSets",
    last_login AS "in",
    created_at AS up,
    signup_country,
    signup_ip_address,
    attested_us_resident,
    ugc_consent_accepted_at,
    beta_features AS beta
FROM public.users u;

ALTER VIEW v_users OWNER TO db_owner;
GRANT SELECT ON v_users TO db_app;

COMMENT ON COLUMN users.beta_features IS 'Array of beta feature flags enabled for this user (e.g., plaid, new-charts)';
