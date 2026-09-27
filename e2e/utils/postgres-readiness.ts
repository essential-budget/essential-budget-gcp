/**
 * The e2e setup's "is PostgreSQL up?" probe (D-145).
 *
 * The probe always goes over TCP. A bare `pg_isready` checks the default Unix
 * socket, which only a host-installed server (Postgres.app, Homebrew)
 * provides; local tests now run against Postgres 18 in Docker on
 * localhost:5432, which has no socket (docs/failure-archaeology.md, "Local
 * Postgres must be version 18"), so the bare form reported a running server as
 * down. Every server we use listens on TCP, so TCP is the one check that is
 * right for all of them. CI sets `PGHOST=localhost` and no `PGPORT`, so it
 * probes exactly the server it did before.
 */

type PgEnv = Record<string, string | undefined>;

export function postgresTarget(env: PgEnv = process.env): {
  host: string;
  port: string;
} {
  return { host: env.PGHOST || 'localhost', port: env.PGPORT || '5432' };
}

/** Arguments for `pg_isready`, passed as argv so no shell reads them. */
export function pgIsReadyArgs(env: PgEnv = process.env): string[] {
  const { host, port } = postgresTarget(env);
  return ['-h', host, '-p', port, '-q'];
}

export function postgresNotRunningMessage(
  isCi: boolean,
  env: PgEnv = process.env,
): string {
  if (isCi) return 'PostgreSQL service is not running.';
  const { host, port } = postgresTarget(env);
  return (
    `PostgreSQL is not accepting connections on ${host}:${port}. ` +
    'Start your local Postgres 18 server (see docs/failure-archaeology.md, ' +
    '"Local Postgres must be version 18").'
  );
}
