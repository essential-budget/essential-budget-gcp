-- Migration 084: user-specified community area on receipt_share_settings
-- (receipt Plan 2.5).
--
-- The community price comparison ("you vs your area") needs to know the user's
-- area. Rather than infer it from the most-recent receipt (fragile: a single
-- out-of-town scan would flip the whole comparison's location), the user
-- specifies it as a setting at whatever granularity they want: a ZIP, a city,
-- or a state. All columns are nullable; an all-null area means "not set yet"
-- and the app prompts the user to set it.

ALTER TABLE receipt_share_settings
    ADD COLUMN IF NOT EXISTS area_country character(2),
    ADD COLUMN IF NOT EXISTS area_state text,
    ADD COLUMN IF NOT EXISTS area_city text,
    ADD COLUMN IF NOT EXISTS area_postal character varying(12);
