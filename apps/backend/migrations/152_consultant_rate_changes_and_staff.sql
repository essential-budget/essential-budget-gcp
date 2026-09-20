-- ============================================================================
-- 152: Sequential consultant contracts + staff-gated wrappers
-- ============================================================================
-- The same person can later earn a higher percent of profit. That is a NEW
-- row with a new starts_on, not an in-place UPDATE of equity_percent (the
-- old percent still applies to the book originated in the old window).
--
-- fn_add_consultant now closes any contract for the same name and
-- consultant_type (case-insensitive name, trimmed) that still covers the
-- new start date, setting ends_on to the day before, then refuses any
-- remaining overlap. Two types for the same name may overlap. Staff API
-- wrappers re-check users.is_staff before they read or write.

CREATE INDEX IF NOT EXISTS idx_consultants_name_type_lower
  ON consultants (lower(btrim(name)), consultant_type);

COMMENT ON TABLE consultants IS
  'Consultant contracts. consultant_type is the role (social_media today; add values to consultants_type_chk and CONSULTANT_TYPES together). One person over time is several rows: a later percent is a new starts_on. equity_percent is percent of profit (5.0000 = 5%) on Premium subscriptions whose first paid charge falls on [starts_on, ends_on].';

CREATE OR REPLACE FUNCTION fn_add_consultant(
  p_name text,
  p_consultant_type text,
  p_starts_on date,
  p_ends_on date,
  p_equity_percent numeric,
  p_notes text DEFAULT NULL
) RETURNS consultants
LANGUAGE plpgsql
AS $$
DECLARE
  v_name text;
  v_type text;
  v_notes text;
  v_open consultants%ROWTYPE;
  v_overlap consultants%ROWTYPE;
  result consultants;
BEGIN
  v_name := btrim(p_name);
  v_type := btrim(COALESCE(p_consultant_type, ''));
  v_notes := nullif(btrim(COALESCE(p_notes, '')), '');

  IF v_name IS NULL OR v_name = '' THEN
    RAISE EXCEPTION 'INVALID_CONSULTANT: Consultant name is required';
  END IF;
  IF v_type IS NULL OR v_type NOT IN ('social_media') THEN
    RAISE EXCEPTION 'INVALID_CONSULTANT: consultant_type is required';
  END IF;
  IF p_starts_on IS NULL THEN
    RAISE EXCEPTION 'INVALID_CONSULTANT: starts_on is required';
  END IF;
  IF p_equity_percent IS NULL OR p_equity_percent < 0 OR p_equity_percent > 100 THEN
    RAISE EXCEPTION 'INVALID_CONSULTANT: equity_percent must be between 0 and 100';
  END IF;
  IF p_ends_on IS NOT NULL AND p_ends_on < p_starts_on THEN
    RAISE EXCEPTION 'INVALID_CONSULTANT: ends_on must be on or after starts_on';
  END IF;

  SELECT * INTO v_open
  FROM consultants
  WHERE lower(btrim(name)) = lower(v_name)
    AND consultant_type = v_type
    AND ends_on IS NULL
    AND starts_on >= p_starts_on
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'CONTRACT_OVERLAP: An open contract for this name and type already starts on or after %. End it first, or pick a later start.',
      p_starts_on;
  END IF;

  -- A later higher percent: close or shorten any window that still covers
  -- the new start so the two books cannot claim the same origin date.
  UPDATE consultants
  SET
    ends_on = p_starts_on - 1,
    updated_at = NOW()
  WHERE lower(btrim(name)) = lower(v_name)
    AND consultant_type = v_type
    AND starts_on < p_starts_on
    AND (ends_on IS NULL OR ends_on >= p_starts_on);

  SELECT * INTO v_overlap
  FROM consultants
  WHERE lower(btrim(name)) = lower(v_name)
    AND consultant_type = v_type
    AND starts_on <= COALESCE(p_ends_on, DATE '9999-12-31')
    AND COALESCE(ends_on, DATE '9999-12-31') >= p_starts_on
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'CONTRACT_OVERLAP: This window overlaps an existing contract for the same name and type (starts %). End or shorten that row first.',
      v_overlap.starts_on;
  END IF;

  INSERT INTO consultants (
    name, consultant_type, starts_on, ends_on, equity_percent, notes
  ) VALUES (
    v_name, v_type, p_starts_on, p_ends_on, p_equity_percent, v_notes
  )
  RETURNING * INTO result;

  RETURN result;
END;
$$;

ALTER FUNCTION fn_add_consultant(text, text, date, date, numeric, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_add_consultant(text, text, date, date, numeric, text) TO db_app;

CREATE OR REPLACE FUNCTION fn_list_consultants()
RETURNS SETOF consultants
LANGUAGE sql
STABLE
AS $$
  SELECT * FROM consultants
  ORDER BY consultant_type, lower(name), starts_on DESC, id;
$$;

ALTER FUNCTION fn_list_consultants() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_list_consultants() TO db_app;

CREATE OR REPLACE FUNCTION fn_staff_list_consultants(
  p_staff_user_id uuid
)
RETURNS SETOF consultants
LANGUAGE sql
STABLE
AS $$
  SELECT c.*
  FROM consultants c
  WHERE EXISTS (
    SELECT 1 FROM users staff
    WHERE staff.id = p_staff_user_id
      AND staff.is_staff
  )
  ORDER BY c.consultant_type, lower(c.name), c.starts_on DESC, c.id;
$$;

ALTER FUNCTION fn_staff_list_consultants(uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_staff_list_consultants(uuid) TO db_app;

CREATE OR REPLACE FUNCTION fn_staff_add_consultant(
  p_staff_user_id uuid,
  p_name text,
  p_consultant_type text,
  p_starts_on date,
  p_ends_on date,
  p_equity_percent numeric,
  p_notes text DEFAULT NULL
) RETURNS SETOF consultants
LANGUAGE plpgsql
AS $$
DECLARE
  result consultants;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM users staff
    WHERE staff.id = p_staff_user_id
      AND staff.is_staff
  ) THEN
    RETURN;
  END IF;
  result := fn_add_consultant(
    p_name, p_consultant_type, p_starts_on, p_ends_on, p_equity_percent, p_notes
  );
  RETURN NEXT result;
END;
$$;

ALTER FUNCTION fn_staff_add_consultant(uuid, text, text, date, date, numeric, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_staff_add_consultant(uuid, text, text, date, date, numeric, text) TO db_app;

CREATE OR REPLACE FUNCTION fn_staff_consultant_equity(
  p_staff_user_id uuid,
  p_consultant_id uuid,
  p_from date,
  p_to date
)
RETURNS TABLE (
  consultant_id uuid,
  consultant_name text,
  consultant_type text,
  contract_starts_on date,
  contract_ends_on date,
  equity_percent numeric,
  range_from date,
  range_to date,
  book_subscriptions bigint,
  revenue_cents bigint,
  ai_cost_cents bigint,
  plaid_cost_cents bigint,
  paddle_fee_cents bigint,
  hosting_cost_cents bigint,
  total_cost_cents bigint,
  profit_cents bigint,
  equity_owed_cents bigint
)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM users staff
    WHERE staff.id = p_staff_user_id
      AND staff.is_staff
  ) THEN
    RETURN;
  END IF;
  RETURN QUERY
    SELECT * FROM admin_consultant_equity(p_consultant_id, p_from, p_to);
END;
$$;

ALTER FUNCTION fn_staff_consultant_equity(uuid, uuid, date, date) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_staff_consultant_equity(uuid, uuid, date, date) TO db_app;
