-- ============================================================================
-- 118: Database access for the scheduled-jobs runner
-- ============================================================================
-- Scheduled jobs are moving out of the API and into their own GCP project
-- (`your-jobs-project`) so a job's execution never depends on the API service and
-- a compromised job cannot reach the API project's resources. The jobs run as
-- their own least-privilege identity,
-- `eb-jobs-runner@your-jobs-project.iam.gserviceaccount.com`, rather than the
-- `appspot` account the public API runs as.
--
-- Cloud SQL IAM authentication has two halves and only one of them is IAM:
--   1. `gcloud sql users create --type=CLOUD_IAM_SERVICE_ACCOUNT` creates a
--      Postgres role named after the service account. Done operationally,
--      because it is an instance-level action, not schema.
--   2. That role starts with NO privileges on anything. This migration is the
--      second half: it makes the runner a member of `db_app`, the runtime
--      CRUD role every table grants to.
--
-- Every other principal on this instance (the appspot and compute service
-- accounts) was granted out of band, which is why none of it is written down
-- anywhere. That is the state this file deliberately breaks with: a principal
-- that needs database access to do its job belongs in version control, so it
-- is reproducible and reviewable rather than remembered.
--
-- The role name is the service account email WITHOUT the
-- `.gserviceaccount.com` suffix, which is how Cloud SQL names IAM roles.

DO $$
BEGIN
  -- Guarded on BOTH roles existing. `db_app` and the IAM role are created by
  -- infrastructure, not by migrations, so neither exists on the scratch
  -- database that `generate-types-from-migrations.sh` builds from empty. An
  -- unguarded GRANT would fail there and break the types pipeline for a
  -- statement that has nothing to do with schema.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'db_app')
     AND EXISTS (
       SELECT 1 FROM pg_roles WHERE rolname = 'eb-jobs-runner@your-jobs-project.iam'
     )
  THEN
    -- Wrapped so this can never fail a deploy. Granting membership in a role
    -- requires ADMIN OPTION on it, and the migration runs as the CI service
    -- account, which may not hold that on `db_app`. A missing grant costs the
    -- jobs their database access, which is visible the first time one runs; a
    -- failed migration would take the whole backend deploy down with it, and
    -- that trade is not worth making for a one-time principal grant.
    BEGIN
      GRANT db_app TO "eb-jobs-runner@your-jobs-project.iam";
      RAISE NOTICE 'Granted db_app to eb-jobs-runner@your-jobs-project.iam';
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE WARNING 'Could not grant db_app to eb-jobs-runner@your-jobs-project.iam (needs ADMIN OPTION on db_app). Run it manually as an admin.';
    END;
  ELSE
    RAISE NOTICE 'Skipped: db_app or eb-jobs-runner@your-jobs-project.iam not present on this database';
  END IF;
END $$;
