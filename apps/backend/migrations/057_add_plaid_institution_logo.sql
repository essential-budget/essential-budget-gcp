-- Migration: Cache Plaid institution metadata in a shared, deduplicated table
--
-- Plaid's /institutions/get_by_id endpoint returns institution metadata
-- (display name, base64 PNG logo, primary color, homepage URL) keyed by
-- institution_id. The institution_id is global to Plaid: every user that
-- connects through Wells Fargo gets the same institution_id, so the logo
-- and metadata are identical across users.
--
-- Storing the logo on plaid_items would duplicate the same base64 PNG
-- for every user that links the same bank. This table keeps one row per
-- institution_id, shared by every plaid_items row that references it.
--
-- The lazy-backfill path on /api/plaid/accounts fetches and upserts a row
-- here when an item references an institution_id that has no cached row.
-- New connections written by /api/plaid/exchange-token also upsert at
-- creation time. After a row exists, subsequent reads are local DB lookups.
--
-- The table is global metadata (no user_id) and contains no PII; institution
-- id, name, and logo are public information published by Plaid.

CREATE TABLE IF NOT EXISTS plaid_institutions (
  institution_id VARCHAR(255) PRIMARY KEY,
  name VARCHAR(255),
  logo TEXT,                                -- Base64 PNG (152x152), or empty string if Plaid has no logo for this institution
  primary_color TEXT,                       -- Hex color string from Plaid, e.g. '#005baa'
  url TEXT,                                 -- Institution homepage URL
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE plaid_institutions OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON plaid_institutions TO db_app;

COMMENT ON TABLE plaid_institutions IS
  'Shared cache of institution metadata from Plaid /institutions/get_by_id. One row per institution_id, joined by plaid_items.institution_id.';

COMMENT ON COLUMN plaid_institutions.logo IS
  'Base64-encoded PNG logo (152x152). Empty string means Plaid has no logo for this institution.';
