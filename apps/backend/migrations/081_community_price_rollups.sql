-- Migration 081: Community prices (receipt Plan 2, phase 2.5).
--
-- The privacy-critical pooled-analytics schema. Three tables, all
-- extension-only (core budget tables untouched), all owned by db_owner with
-- runtime CRUD granted to db_app:
--
--   1. shared_price_facts   - the staging FACTS table. One row per eligible,
--      opt-in, parser-extracted line item. NO user FK: identity is reduced to a
--      one-way SALTED contributor key (HMAC of the user id under a
--      per-deployment secret) so the rollup job can count DISTINCT contributors
--      per cell for k-anonymity WITHOUT ever storing who contributed. Written
--      only by the contribution job for users whose receipt_share_settings are
--      enabled (decisions 7/8/10). Read ONLY by the rollup job, NEVER by a
--      request path (Cloud SQL performance history: cloud-sql-performance-fix.md).
--
--   2. community_price_rollups - the published, k-anonymized AGGREGATE table and
--      the ONLY table user-facing queries touch (Plan 2 section 4.2). A cell is
--      published only when it clears the k-anonymity threshold (>= 20 distinct
--      contributors, decision 1, for ALL geo levels). The query API walks
--      postal -> city -> state -> national and returns the first published cell.
--
--   3. shared_contributor_quarantine - persistent contributor trust state for
--      the rollup job's quarantine step (decision 2): contributors whose data is
--      repeatedly outlying across cells accumulate strikes and are silently held
--      out of future rollups.
--
-- DEVIATIONS from the Plan 2 section 4.2 draft DDL (justified by LOCKED
-- decisions 1 + 2, recorded in the progress tracker):
--   - community_price_rollups gains a 'P' postal geo_level and a `postal`
--     column. The draft DDL listed only 'N'/'S'/'C'; decision 2 collects
--     city + postal and decision 1 sets k = 20 at ALL geo levels including
--     postal, and the query API (section 4.4) walks postal first.
--   - shared_contributor_quarantine is not in the draft DDL; the quarantine
--     rule (decision 2) needs persistent cross-run state, so its table ships
--     with the rest of the 2.5 schema.

-- ============================================================================
-- 1. shared_price_facts (staging; no user FK; salted contributor key)
-- ============================================================================

CREATE TABLE IF NOT EXISTS shared_price_facts (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    -- HMAC-SHA256(user_id, per-deployment secret), hex. One-way: lets the
    -- rollup job count distinct contributors per cell without storing identity.
    -- The contribution job deletes-by-key to refresh and to sweep revocations.
    contributor_key text NOT NULL,
    product_canonical text NOT NULL,
    taxonomy_version smallint NOT NULL,
    unit text,                          -- 'gal', 'lb', 'ea', null when unknown
    unit_price integer NOT NULL,        -- cents, effective per-unit price
    currency character(3) NOT NULL,
    week date NOT NULL,                 -- week start (Monday) of the purchase
    country character(2),
    state text,
    city text,
    postal character varying(12),
    created_at timestamptz DEFAULT now() NOT NULL
);

ALTER TABLE shared_price_facts OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON shared_price_facts TO db_app;

-- Delete-by-key (contribution refresh, revocation sweep, quarantine exclusion).
CREATE INDEX IF NOT EXISTS idx_shared_price_facts_contributor
    ON shared_price_facts (contributor_key);

-- The rollup job's GROUP BY / scan order (the ONLY reader of this table).
CREATE INDEX IF NOT EXISTS idx_shared_price_facts_rollup
    ON shared_price_facts
       (product_canonical, taxonomy_version, currency, unit,
        country, state, city, postal, week);

-- ============================================================================
-- 2. community_price_rollups (published aggregates; the ONLY table queries hit)
-- ============================================================================

CREATE TABLE IF NOT EXISTS community_price_rollups (
    product_canonical text NOT NULL,
    taxonomy_version smallint NOT NULL,
    geo_level character(1) NOT NULL,    -- 'N' national | 'S' state | 'C' city | 'P' postal
    country character(2) NOT NULL,
    state text,                         -- null at national level
    city text,                          -- null above city level
    postal character varying(12),       -- non-null only at postal ('P') level
    week date NOT NULL,                 -- week start
    currency character(3) NOT NULL,
    unit text,
    median_unit_price integer NOT NULL,
    p25_unit_price integer,
    p75_unit_price integer,
    sample_count integer NOT NULL,      -- contributing fact rows (after outlier trim)
    contributor_count integer NOT NULL, -- DISTINCT contributors; always >= k when published
    refreshed_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT community_price_rollups_geo_level_check
        CHECK (geo_level IN ('N', 'S', 'C', 'P'))
);

ALTER TABLE community_price_rollups OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON community_price_rollups TO db_app;

-- The single geo-fallback lookup index (Plan 2 section 4.2 "indexed lookup, not
-- a search"). Leading columns are always equality-fixed by the query; the geo
-- columns are fixed (or IS NULL) per level; week DESC serves "latest cell".
CREATE INDEX IF NOT EXISTS idx_community_price_rollups_lookup
    ON community_price_rollups
       (product_canonical, taxonomy_version, currency, unit, geo_level,
        country, state, city, postal, week DESC);

-- ============================================================================
-- 3. shared_contributor_quarantine (persistent contributor trust state)
-- ============================================================================

CREATE TABLE IF NOT EXISTS shared_contributor_quarantine (
    contributor_key text NOT NULL PRIMARY KEY,
    outlier_strikes integer NOT NULL DEFAULT 0,
    quarantined boolean NOT NULL DEFAULT false,
    first_strike_at timestamptz,
    last_strike_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE shared_contributor_quarantine OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON shared_contributor_quarantine TO db_app;

-- The rollup job excludes quarantined contributors before aggregating.
CREATE INDEX IF NOT EXISTS idx_shared_contributor_quarantine_active
    ON shared_contributor_quarantine (contributor_key) WHERE quarantined = true;
