-- Migration 083: community area density (receipt Plan 2, phase 2.5; decision 6).
--
-- The "build your area" recruiting surface (section 4.4) shows progress toward
-- the k-anonymity threshold as a PERCENTAGE, never a raw count. For a SUPPRESSED
-- area there is no published community_price_rollups row to read the count from,
-- and the request path may NEVER scan shared_price_facts (Cloud SQL performance
-- history). So the rollup job precomputes, per area, the number of DISTINCT
-- contributors and writes it here - a tiny table the request path CAN read to
-- derive the percentage (count / k), exposing only the percentage to the client.
--
-- Unlike community_price_rollups, this is NOT a published aggregate and is NOT
-- sticky: it is a current-state recruitment hint, fully refreshed each run, so
-- it falls when contributors leave.

CREATE TABLE IF NOT EXISTS community_area_density (
    geo_level character(1) NOT NULL,    -- 'N' national | 'S' state | 'C' city | 'P' postal
    country character(2) NOT NULL,
    state text,
    city text,
    postal character varying(12),
    contributor_count integer NOT NULL, -- DISTINCT contributors active in the area
    refreshed_at timestamptz DEFAULT now() NOT NULL,
    CONSTRAINT community_area_density_geo_level_check
        CHECK (geo_level IN ('N', 'S', 'C', 'P'))
);

ALTER TABLE community_area_density OWNER TO db_owner;
GRANT SELECT, INSERT, UPDATE, DELETE ON community_area_density TO db_app;

-- Null-safe unique cell key (Postgres 15+ NULLS NOT DISTINCT) for the area
-- lookup the request path does (geo_level + the area's geo values).
CREATE UNIQUE INDEX IF NOT EXISTS idx_community_area_density_cell
    ON community_area_density
       (geo_level, country, state, city, postal)
    NULLS NOT DISTINCT;
