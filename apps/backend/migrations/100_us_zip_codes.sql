-- Migration 100: US ZIP lookup table for Community Prices area fallback.
--
-- The mobile UI asks only for an optional ZIP to avoid making the comparison
-- setting feel like an address collection flow. Community Prices still needs
-- ZIP -> city/state fallback, so this table stores a server-side lookup derived
-- from a free public postal-code dataset. No user-specific data is stored here.

CREATE TABLE IF NOT EXISTS us_zip_codes (
    postal_code varchar(12) PRIMARY KEY,
    preferred_city text,
    preferred_state character(2) NOT NULL,
    source_dataset text NOT NULL DEFAULT 'geonames-us-postal',
    source_version text,
    source_last_modified text,
    source_etag text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT us_zip_codes_state_check CHECK (preferred_state ~ '^[A-Z]{2}$')
);

CREATE TABLE IF NOT EXISTS zip_code_dataset_sync (
    dataset_key text PRIMARY KEY,
    source_url text NOT NULL,
    source_etag text,
    source_last_modified text,
    source_version text,
    source_content_hash text,
    last_checked_at timestamptz,
    last_imported_at timestamptz,
    rows_imported integer NOT NULL DEFAULT 0,
    last_status text NOT NULL DEFAULT 'never',
    last_error text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT zip_code_dataset_sync_status_check
      CHECK (last_status IN ('never', 'checked', 'skipped', 'imported', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_us_zip_codes_state ON us_zip_codes(preferred_state);

ALTER TABLE us_zip_codes OWNER TO db_owner;
ALTER TABLE zip_code_dataset_sync OWNER TO db_owner;

GRANT SELECT ON us_zip_codes TO db_app;
GRANT SELECT, INSERT, UPDATE ON zip_code_dataset_sync TO db_app;
GRANT INSERT, UPDATE, DELETE ON us_zip_codes TO db_app;

COMMENT ON TABLE us_zip_codes IS 'Server-side ZIP -> city/state lookup for Community Prices comparison fallback.';
COMMENT ON TABLE zip_code_dataset_sync IS 'Metadata from the monthly ZIP lookup sync job.';
