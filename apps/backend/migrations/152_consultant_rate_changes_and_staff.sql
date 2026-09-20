-- ============================================================================
-- 152: Sequential consultant contracts + staff-gated wrappers
-- ============================================================================
-- The same person can later earn a higher percent of profit. That is a NEW
-- row with a new starts_on, not an in-place UPDATE of equity_percent (the
-- old percent still applies to the book originated in the old window).
--
-- fn_add_social_media_consultant now closes any contract for the same name
-- (case-insensitive, trimmed) that still covers the new start date, setting
-- ends_on to the day before, then refuses any remaining overlap. Staff API
-- wrappers re-check users.is_staff before they read or write.

CREATE INDEX IF NOT EXISTS idx_social_media_consultants_name_lower
  ON social_media_consultants (lower(btrim(name)));

COMMENT ON TABLE social_media_consultants IS
  'Social Media consultant contracts. One person over time is several rows: a later percent is a new starts_on. equity_percent is percent of profit (5.0000 = 5%) on Premium subscriptions whose first paid charge falls on [starts_on, ends_on].';

CREATE OR REPLACE FUNCTION fn_add_social_media_consultant(
  p_name text,
  p_starts_on date,
  p_ends_on date,
  p_equity_percent numeric,
  p_notes text DEFAULT NULL
) RETURNS social_media_consultants
LANGUAGE plpgsql
AS $$
DECLARE
  v_name text;
  v_notes text;
  v_open social_media_consultants%ROWTYPE;
  v_overlap social_media_consultants%ROWTYPE;
  result social_media_consultants;
BEGIN
  v_name := btrim(p_name);
  v_notes := nullif(btrim(COALESCE(p_notes, '')), '');

  IF v_name IS NULL OR v_name = '' THEN
    RAISE EXCEPTION 'INVALID_CONSULTANT: Consultant name is required';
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
  FROM social_media_consultants
  WHERE lower(btrim(name)) = lower(v_name)
    AND ends_on IS NULL
    AND starts_on >= p_starts_on
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'CONTRACT_OVERLAP: An open contract for this name already starts on or after %. End it first, or pick a later start.',
      p_starts_on;
  END IF;

  -- A later higher percent: close or shorten any window that still covers
  -- the new start so the two books cannot claim the same origin date.
  UPDATE social_media_consultants
  SET
    ends_on = p_starts_on - 1,
    updated_at = NOW()
  WHERE lower(btrim(name)) = lower(v_name)
    AND starts_on < p_starts_on
    AND (ends_on IS NULL OR ends_on >= p_starts_on);

  SELECT * INTO v_overlap
  FROM social_media_consultants
  WHERE lower(btrim(name)) = lower(v_name)
    AND starts_on <= COALESCE(p_ends_on, DATE '9999-12-31')
    AND COALESCE(ends_on, DATE '9999-12-31') >= p_starts_on
  LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION
      'CONTRACT_OVERLAP: This window overlaps an existing contract for the same name (starts %). End or shorten that row first.',
      v_overlap.starts_on;
  END IF;

  INSERT INTO social_media_consultants (
    name, starts_on, ends_on, equity_percent, notes
  ) VALUES (
    v_name, p_starts_on, p_ends_on, p_equity_percent, v_notes
  )
  RETURNING * INTO result;

  RETURN result;
END;
$$;

ALTER FUNCTION fn_add_social_media_consultant(text, date, date, numeric, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_add_social_media_consultant(text, date, date, numeric, text) TO db_app;

CREATE OR REPLACE FUNCTION fn_list_social_media_consultants()
RETURNS SETOF social_media_consultants
LANGUAGE sql
STABLE
AS $$
  SELECT * FROM social_media_consultants
  ORDER BY lower(name), starts_on DESC, id;
$$;

ALTER FUNCTION fn_list_social_media_consultants() OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_list_social_media_consultants() TO db_app;

CREATE OR REPLACE FUNCTION fn_staff_list_social_media_consultants(
  p_staff_user_id uuid
)
RETURNS SETOF social_media_consultants
LANGUAGE sql
STABLE
AS $$
  SELECT c.*
  FROM social_media_consultants c
  WHERE EXISTS (
    SELECT 1 FROM users staff
    WHERE staff.id = p_staff_user_id
      AND staff.is_staff
  )
  ORDER BY lower(c.name), c.starts_on DESC, c.id;
$$;

ALTER FUNCTION fn_staff_list_social_media_consultants(uuid) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_staff_list_social_media_consultants(uuid) TO db_app;

CREATE OR REPLACE FUNCTION fn_staff_add_social_media_consultant(
  p_staff_user_id uuid,
  p_name text,
  p_starts_on date,
  p_ends_on date,
  p_equity_percent numeric,
  p_notes text DEFAULT NULL
) RETURNS SETOF social_media_consultants
LANGUAGE plpgsql
AS $$
DECLARE
  result social_media_consultants;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM users staff
    WHERE staff.id = p_staff_user_id
      AND staff.is_staff
  ) THEN
    RETURN;
  END IF;
  result := fn_add_social_media_consultant(
    p_name, p_starts_on, p_ends_on, p_equity_percent, p_notes
  );
  RETURN NEXT result;
END;
$$;

ALTER FUNCTION fn_staff_add_social_media_consultant(uuid, text, date, date, numeric, text) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION fn_staff_add_social_media_consultant(uuid, text, date, date, numeric, text) TO db_app;

CREATE OR REPLACE FUNCTION fn_staff_consultant_equity(
  p_staff_user_id uuid,
  p_consultant_id uuid,
  p_from date,
  p_to date
)
RETURNS TABLE (
  consultant_id uuid,
  consultant_name text,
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
