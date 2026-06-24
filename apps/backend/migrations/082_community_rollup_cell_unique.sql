-- Migration 082: unique cell key on community_price_rollups (receipt Plan 2,
-- phase 2.5).
--
-- The rollup job (B3) publishes with INSERT ... ON CONFLICT DO UPDATE so a
-- re-run REPLACES a cell's values rather than duplicating the row, and a cell
-- that drops below the k-anonymity threshold on a later run is simply not in the
-- candidate set, so it is left in place (decision 8: published, k-anonymized
-- aggregates persist past revocation - the job never deletes a published cell).
-- ON CONFLICT needs a unique index over the full cell identity.
--
-- NULLS NOT DISTINCT (Postgres 15+) is required: state/city/postal/unit are
-- legitimately null at higher geo levels / for unitless products, and two cells
-- that differ only by a null in one of those columns are the SAME cell, so the
-- conflict target must treat those nulls as equal.

CREATE UNIQUE INDEX IF NOT EXISTS idx_community_price_rollups_cell
    ON community_price_rollups
       (product_canonical, taxonomy_version, geo_level, country,
        state, city, postal, week, currency, unit)
    NULLS NOT DISTINCT;
