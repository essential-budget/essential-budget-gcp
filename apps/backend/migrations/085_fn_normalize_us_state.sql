-- Migration 085: normalize US state to its 2-letter USPS code (receipt
-- Plan 2.5).
--
-- The receipt parser stores the printed store state as free text (e.g. "CA",
-- "ca", "California"). The community-area picker stores the 2-letter code. For
-- the "you vs your area" comparison to match, the pooled prices must use the
-- same canonical form. The contribution job (the ONLY writer of
-- shared_price_facts.state) runs each fact's state through this function, so
-- everything downstream (rollup cells + area density) is canonical too.
--
-- Returns the uppercase code for a recognized code or full name; NULL for blank
-- or unrecognized input (an unplaceable state simply does not form state/city
-- cells; national + postal still work).

CREATE OR REPLACE FUNCTION fn_normalize_us_state(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN input IS NULL OR btrim(input) = '' THEN NULL
    WHEN upper(btrim(input)) IN (
      'AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN',
      'IA','KS','KY','LA','ME','MD','MA','MI','MN','MS','MO','MT','NE','NV','NH',
      'NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT',
      'VT','VA','WA','WV','WI','WY'
    ) THEN upper(btrim(input))
    ELSE (
      SELECT code FROM (VALUES
        ('alabama','AL'),('alaska','AK'),('arizona','AZ'),('arkansas','AR'),
        ('california','CA'),('colorado','CO'),('connecticut','CT'),
        ('delaware','DE'),('district of columbia','DC'),('washington dc','DC'),
        ('washington d.c.','DC'),('florida','FL'),('georgia','GA'),
        ('hawaii','HI'),('idaho','ID'),('illinois','IL'),('indiana','IN'),
        ('iowa','IA'),('kansas','KS'),('kentucky','KY'),('louisiana','LA'),
        ('maine','ME'),('maryland','MD'),('massachusetts','MA'),
        ('michigan','MI'),('minnesota','MN'),('mississippi','MS'),
        ('missouri','MO'),('montana','MT'),('nebraska','NE'),('nevada','NV'),
        ('new hampshire','NH'),('new jersey','NJ'),('new mexico','NM'),
        ('new york','NY'),('north carolina','NC'),('north dakota','ND'),
        ('ohio','OH'),('oklahoma','OK'),('oregon','OR'),('pennsylvania','PA'),
        ('rhode island','RI'),('south carolina','SC'),('south dakota','SD'),
        ('tennessee','TN'),('texas','TX'),('utah','UT'),('vermont','VT'),
        ('virginia','VA'),('washington','WA'),('west virginia','WV'),
        ('wisconsin','WI'),('wyoming','WY')
      ) AS s(name, code)
      WHERE s.name = lower(btrim(input))
    )
  END
$$;

ALTER FUNCTION fn_normalize_us_state(text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_normalize_us_state(text) TO db_app;
