-- Migration 105: compare app-update versions semantically.
--
-- The original function treated any version inequality as an available update
-- and picked the latest app_updates row by created_at. That allowed a lower
-- version registered later (for example 1.8.187 after 1.8.190) to prompt users
-- to "upgrade" backwards. Only valid x.y.z versions are considered, and the
-- selected update must be semantically greater than the client's current
-- version.

CREATE OR REPLACE FUNCTION public.fn_get_pending_app_update(
  p_user_id uuid,
  p_current_version character varying
) RETURNS TABLE(
  id uuid,
  version character varying,
  release_notes text,
  created_at timestamp with time zone
)
LANGUAGE plpgsql STABLE
AS $$
BEGIN
  RETURN QUERY
  WITH parsed_current AS (
    SELECT regexp_match(
      p_current_version,
      '^([0-9]+)\.([0-9]+)\.([0-9]+)$'
    ) AS parts
  ),
  current_version AS (
    SELECT
      COALESCE(parts[1]::integer, -1) AS major,
      COALESCE(parts[2]::integer, -1) AS minor,
      COALESCE(parts[3]::integer, -1) AS patch
    FROM parsed_current
  ),
  parsed_updates AS (
    SELECT
      au.id,
      au.version,
      au.release_notes,
      au.created_at,
      regexp_match(
        au.version,
        '^([0-9]+)\.([0-9]+)\.([0-9]+)$'
      ) AS parts
    FROM app_updates au
  ),
  versioned_updates AS (
    SELECT
      pu.id,
      pu.version,
      pu.release_notes,
      pu.created_at,
      pu.parts[1]::integer AS major,
      pu.parts[2]::integer AS minor,
      pu.parts[3]::integer AS patch
    FROM parsed_updates pu
    WHERE pu.parts IS NOT NULL
  )
  SELECT
    vu.id,
    vu.version,
    vu.release_notes,
    vu.created_at
  FROM versioned_updates vu
  CROSS JOIN current_version cv
  WHERE (vu.major, vu.minor, vu.patch) > (cv.major, cv.minor, cv.patch)
    -- Only show updates released after user signed up.
    AND vu.created_at > (SELECT u.created_at FROM users u WHERE u.id = p_user_id)
    -- Exclude dismissed updates.
    AND NOT EXISTS (
      SELECT 1 FROM user_app_update_dismissals d
      WHERE d.user_id = p_user_id AND d.app_update_id = vu.id
    )
  ORDER BY vu.major DESC, vu.minor DESC, vu.patch DESC, vu.created_at DESC
  LIMIT 1;
END;
$$;

ALTER FUNCTION public.fn_get_pending_app_update(uuid, character varying) OWNER TO db_owner;
GRANT EXECUTE ON FUNCTION public.fn_get_pending_app_update(uuid, character varying) TO db_app;

COMMENT ON FUNCTION public.fn_get_pending_app_update(uuid, character varying)
IS 'Returns the highest semantic app update newer than the client version, or NULL if the client is up to date or ahead.';
