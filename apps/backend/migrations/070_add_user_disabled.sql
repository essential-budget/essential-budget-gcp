-- ============================================================================
-- 070: ACCOUNT DISABLE FLAG
-- ============================================================================
-- Replaces Firebase checkRevoked as the ban-enforcement mechanism (finding
-- B-H1, docs/code-reviews/2026-06-10-performance-review.md; spec in
-- docs/plans/performance-fixes/auth-change-verification.md).
--
-- checkRevoked made a remote Google API call on every authenticated request
-- (~50-200ms). Enforcement moves to this column, read from the user row that
-- the auth middleware already fetches per request (zero added queries), and
-- takes effect on the banned user's next request instead of within 1 hour.
--
-- Idempotent.
-- ============================================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_reason text;

COMMENT ON COLUMN users.disabled_at IS 'When set, all authenticated requests are rejected with 403 ACCOUNT_DISABLED. Replaces Firebase checkRevoked enforcement. Set/cleared via the admin disable/enable endpoints, which also toggle the Firebase account and publish the user:disabled SSE event.';

-- Expose on v_users so the per-request middleware fetch sees it. Column is
-- appended at the end, so CREATE OR REPLACE is valid. Mirrors the 044
-- definition plus disabled_at.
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
    beta_features AS beta,
    disabled_at
FROM public.users u;

ALTER VIEW v_users OWNER TO db_owner;
GRANT SELECT ON v_users TO db_app;
