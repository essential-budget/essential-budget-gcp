-- Migration 147: the 90-day retention for frontend_errors runs as the table
-- owner (defect D-101, approved by James 2026-08-23; the error-log milestone's
-- amendment of the same date, docs/plans/2026-08-22-error-log-milestone.md;
-- docs/core-platform/features/error-log/README.md).
--
-- WHY THIS EXISTS. `fn_cleanup_old_frontend_errors()` (001) is the body the
-- `frontend-errors` cron job calls every night
-- (`apps/backend/src/jobs/cron-job-definitions.ts`, `SELECT
-- fn_cleanup_old_frontend_errors()`). It was a plain `LANGUAGE plpgsql`
-- function, so its `DELETE FROM frontend_errors` ran with the CALLER's
-- privileges. `frontend_errors` is the only table in the schema with row-level
-- security enabled (001: `frontend_errors_insert_all` for INSERT,
-- `frontend_errors_select_own` for SELECT, keyed on `app.current_user_id`,
-- which the application never sets). There is no DELETE policy, and with row
-- security enabled and no policy for a command, that command is default-deny
-- for every role that is not the table owner, a superuser or BYPASSRLS. The
-- job runs as the runtime service account, which holds `db_app` only: not the
-- owner (the table is `db_owner`'s since 011), no BYPASSRLS. So in production
-- the cron job ran, the function returned 0 every night, and no row was ever
-- deleted. Locally the connecting user is a member of db_owner (or the
-- superuser) and bypasses the policy, so the same call deletes rows on every
-- developer machine, which is why nothing noticed. The reviewer's probe that
-- found it (rolled back): a row dated 100 days ago, `SET LOCAL ROLE db_app;
-- SELECT fn_cleanup_old_frontend_errors()` returns 0; the same call as the
-- owner returns 1. Re-run on 2026-08-23 before this migration: same result.
--
-- WHAT CHANGES. The function is re-created as `SECURITY DEFINER`, owned by
-- `db_owner`, so the DELETE inside it runs with the table owner's rights
-- regardless of who calls it; owners bypass row security, and the table does
-- not have FORCE ROW LEVEL SECURITY. This is the same mechanism as
-- `fn_frontend_errors_for_user` (146, the read path on this table, which
-- exists for the same reason) and `fn_delete_user` (031). `db_app` keeps
-- EXECUTE on the function and gains no privilege on the table itself: the
-- policies and the CRUD grant from 001/011 stand unchanged. The alternative
-- (a `CREATE POLICY ... FOR DELETE TO db_app USING (true)`) would hand every
-- `db_app` statement unconditional DELETE on the table; the definer confines
-- the owner-level delete to the one statement that needs it, behind a
-- function that takes no arguments.
--
-- WHAT DOES NOT CHANGE. The body is the 001 body, statement for statement:
-- `DELETE ... WHERE created_at < NOW() - INTERVAL '90 days'`, `GET DIAGNOSTICS
-- ... ROW_COUNT`, `RETURN` the count. The retention window stays 90 days. The
-- return type stays `integer`, so the cron job's `result[0]
-- .fn_cleanup_old_frontend_errors` reads the same column it reads today and
-- the job file is untouched.
--
-- SECURITY DEFINER hygiene, the 146 form: `SET search_path = public, pg_temp`
-- (a caller cannot shadow `frontend_errors` or an operator with a same-named
-- object on its own search path; pg_temp pinned LAST so a caller's temp table
-- cannot shadow the real one either), `REVOKE ALL ... FROM PUBLIC`
-- (CREATE OR REPLACE keeps the existing ACL, and 001's function was
-- EXECUTE-to-PUBLIC by default; a definer that deletes must not be), the
-- EXECUTE grant to db_app inside the pg_roles guard (the types pipeline builds
-- a scratch database where infrastructure roles may be absent).
--
-- Idempotent: CREATE OR REPLACE FUNCTION (same signature, same return type, so
-- no DROP is needed and the cron job's call never sees a missing function);
-- ALTER ... OWNER / REVOKE / GRANT are all re-runnable.

-- ---------------------------------------------------------------------------
-- 1. The function, body unchanged, now SECURITY DEFINER.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_cleanup_old_frontend_errors()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM frontend_errors
  WHERE created_at < NOW() - INTERVAL '90 days';

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$;

COMMENT ON FUNCTION public.fn_cleanup_old_frontend_errors() IS
  'Deletes frontend_errors rows older than 90 days and returns the number deleted; called nightly by the frontend-errors cron job. SECURITY DEFINER owned by db_owner ON PURPOSE (migration 147, D-101): the table has row security enabled with INSERT and SELECT policies only, so DELETE is default-deny for the production runtime role db_app, and as a plain function this deleted nothing in production while deleting rows on every developer machine (owner and superuser bypass the policy). The definer runs the DELETE as the table owner. Do not replace with a plain function or "simplify" the SECURITY DEFINER away; if a DELETE policy is ever added instead, remove this note.';

ALTER FUNCTION public.fn_cleanup_old_frontend_errors() OWNER TO db_owner;
REVOKE ALL ON FUNCTION public.fn_cleanup_old_frontend_errors() FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 2. Grant to db_app, guarded on the role existing.
-- ---------------------------------------------------------------------------
--
-- The application role may call the definer function; it gains no privilege
-- on frontend_errors itself.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'db_app') THEN
    GRANT EXECUTE ON FUNCTION public.fn_cleanup_old_frontend_errors() TO db_app;
  END IF;
END $$;
