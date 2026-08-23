-- Migration 146: the user-reported frontend error and the read-your-own-rows
-- path (in-app error log, slice A.2; milestone requirements R6 to R8,
-- representation decisions 2 and 3 of the slice plan;
-- docs/core-platform/features/error-log/README.md).
--
-- WHAT CHANGES ON THE TABLE. `frontend_errors` (001, owner db_owner since
-- 011) gains two columns. `user_note` is what the person typed when they
-- pressed "Report Error" in the Notifications dialog: trimmed by the API, an
-- empty note stored as NULL, capped at 2000 characters (the same cap as
-- `error_message`), and NULL on every automatically collected row.
-- `user_reported` is provenance: true only for rows created by Report Error,
-- never sent by the automatic senders (the global error boundary, the budget
-- service catch blocks, the API client's rate-limit diagnostic), which keep
-- posting exactly what they post today (milestone decision D2). Two facts,
-- two columns: the note is content, the flag is provenance, and a report may
-- legitimately carry no note.
--
-- WHY THE READ IS A SECURITY DEFINER FUNCTION, AND NOT A PLAIN SELECT. This is
-- the only table in the schema with row-level security enabled (001:
-- `frontend_errors_select_own`, keyed on `current_setting('app.current_user_id')`,
-- a setting the application never sets). Local development connects as the
-- OS user, who is a member of db_owner and db_app, and CI connects as the
-- postgres superuser; table owners and superusers bypass row security, so a
-- plain `SELECT ... WHERE user_id = $1` returns rows on every developer
-- machine and in CI. Production connects as the runtime service account,
-- which holds db_app only: not the owner, no BYPASSRLS, so the same select
-- returns ZERO rows, silently. `fn_frontend_errors_for_user` is owned by
-- db_owner (the table owner, which reads past the policy) and runs as its
-- owner, so the same statement answers the same rows under every role. The
-- scoping predicate (`WHERE user_id = p_user_id`) is INSIDE the function, so
-- the caller's identity is the only input; the route passes the
-- authenticated PostgreSQL user id and nothing else. Do not "simplify" this
-- into a repository-side select: it would pass every local and CI test and
-- return nothing in production. (The same trap is why the INSERT in the
-- repository carries no RETURNING: RETURNING applies the SELECT policy, and
-- under db_app the insert then fails outright.)
--
-- SECURITY DEFINER hygiene, the migration-144 form: `SET search_path =
-- public, pg_temp` (a caller cannot shadow a table or operator with a
-- same-named object on its own search path; pg_temp pinned LAST so a caller's
-- temp table cannot shadow the real one either), `REVOKE ALL ... FROM PUBLIC`
-- (new functions are EXECUTE-to-PUBLIC by default), the EXECUTE grant to
-- db_app inside the pg_roles guard (the types pipeline builds a scratch
-- database where infrastructure roles may be absent). The function is STABLE
-- and LANGUAGE sql: one SELECT, no side effects. It is NOT inlined by the
-- planner (PostgreSQL never inlines a SECURITY DEFINER function, nor one with
-- a SET clause); it runs as a function call, and its body still walks
-- idx_frontend_errors_user_id_created_at, so nothing is lost to that.
--
-- THE INDEX. Migration 028 dropped the single-column `idx_frontend_errors_user_id`
-- because the table was insert-only. It no longer is: the read is "this
-- user's rows, newest first, at most n", which `(user_id, created_at DESC)`
-- answers as an index walk with no sort.
--
-- Idempotent: ADD COLUMN IF NOT EXISTS, CREATE INDEX IF NOT EXISTS,
-- CREATE OR REPLACE FUNCTION, role grant guarded on the role existing.

-- ---------------------------------------------------------------------------
-- 1. The two columns.
-- ---------------------------------------------------------------------------

ALTER TABLE frontend_errors
  ADD COLUMN IF NOT EXISTS user_note text;

ALTER TABLE frontend_errors
  ADD COLUMN IF NOT EXISTS user_reported boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN frontend_errors.user_note IS
  'What the person typed when reporting the error from the in-app error log (Notifications dialog, "Report Error"). Trimmed by the API; an empty note is stored as NULL; capped at 2000 characters, the same cap as error_message. NULL on every automatically collected row.';

COMMENT ON COLUMN frontend_errors.user_reported IS
  'true only for rows created by "Report Error" in the in-app error log. The automatic senders (error boundary, budget service catch blocks, rate-limit diagnostic) never send it, so false means the row was collected automatically.';

-- ---------------------------------------------------------------------------
-- 2. The index the read path walks.
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_frontend_errors_user_id_created_at
  ON frontend_errors (user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 3. fn_frontend_errors_for_user: a person's own rows, newest first.
-- ---------------------------------------------------------------------------
--
-- p_limit is clamped to 1..200 here, and NULL means 50, so the function is
-- safe however it is called; the route does not clamp on its own.

CREATE OR REPLACE FUNCTION public.fn_frontend_errors_for_user(
  p_user_id uuid,
  p_limit integer
)
RETURNS TABLE(
  id              uuid,
  error_name      text,
  error_message   text,
  error_stack     text,
  component_stack text,
  url             text,
  user_agent      text,
  app_version     text,
  user_note       text,
  user_reported   boolean,
  created_at      timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT fe.id,
         fe.error_name,
         fe.error_message,
         fe.error_stack,
         fe.component_stack,
         fe.url,
         fe.user_agent,
         fe.app_version,
         fe.user_note,
         fe.user_reported,
         fe.created_at
  FROM frontend_errors fe
  WHERE fe.user_id = p_user_id
  ORDER BY fe.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
$$;

COMMENT ON FUNCTION public.fn_frontend_errors_for_user(uuid, integer) IS
  'In-app error log read path (R8): the caller''s own frontend_errors rows, newest first, at most p_limit (NULL = 50, clamped 1..200), stacks included because they are the caller''s own. SECURITY DEFINER owned by db_owner ON PURPOSE: the table has row security keyed on app.current_user_id, which the app never sets, so under the production runtime role db_app a plain SELECT returns zero rows while passing every local and CI test (owner and superuser bypass the policy). The user_id predicate is inside the function; callers pass the authenticated pgUserId and nothing else. Do not replace with a repository-side select.';

ALTER FUNCTION public.fn_frontend_errors_for_user(uuid, integer) OWNER TO db_owner;
REVOKE ALL ON FUNCTION public.fn_frontend_errors_for_user(uuid, integer) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 4. Grant to db_app, guarded on the role existing.
-- ---------------------------------------------------------------------------
--
-- The application role may call the definer function; it gains no privilege
-- on frontend_errors itself (the table's policies and the CRUD grant from
-- 001/011 stand unchanged).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'db_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_frontend_errors_for_user(uuid, integer) TO db_app;
  END IF;
END $$;
