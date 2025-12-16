-- Migration: UGC (User Generated Content) Consent Tracking
-- Tracks when users accept the community content disclaimer
-- Required for Google Play UGC compliance

-- Add column to track UGC consent acceptance
ALTER TABLE users ADD COLUMN IF NOT EXISTS ugc_consent_accepted_at TIMESTAMPTZ;

COMMENT ON COLUMN users.ugc_consent_accepted_at IS
  'Timestamp when user accepted the UGC/community content disclaimer. NULL if not yet accepted. Required before viewing public budgets, shared budgets, community themes, or community icons.';

-- Update v_users view to include the new field
DROP VIEW IF EXISTS v_users CASCADE;

CREATE VIEW v_users AS
SELECT
  u.id,
  u.firebase_uid,
  u.email AS eml,
  u.display_name AS nm,
  u.username AS un,
  u.bio,
  u.avatar_url AS avatar,
  u.photo_url,
  u.provider AS prv,
  u.locale AS loc,
  u.profile_visible AS vis,
  u.last_login AS "in",
  u.created_at AS up,
  u.signup_country,
  u.signup_ip_address,
  u.attested_us_resident,
  u.ugc_consent_accepted_at
FROM users u;

ALTER VIEW v_users OWNER TO db_owner;
GRANT SELECT ON v_users TO db_app;

COMMENT ON VIEW v_users IS
  'User view with field mappings for API responses.';
