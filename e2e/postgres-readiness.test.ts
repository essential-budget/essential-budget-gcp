/**
 * The e2e setup's PostgreSQL probe (D-145).
 *
 * The bug: locally the probe ran a bare `pg_isready -q`, which checks the Unix
 * socket, and the Docker Postgres 18 server has none, so a running server was
 * reported as down and the pre-push hook blocked every push. The cases below
 * pin the probe to TCP with no environment set (the failing local shape), and
 * pin CI's environment to the same host and port it probed before.
 */
import { describe, it, expect } from 'vitest';
import {
  pgIsReadyArgs,
  postgresNotRunningMessage,
} from './utils/postgres-readiness';

describe('pgIsReadyArgs', () => {
  it('probes TCP on localhost:5432 when no PG variables are set', () => {
    // The local pre-push shape: nothing exported, Docker server on 5432.
    expect(pgIsReadyArgs({})).toEqual(['-h', 'localhost', '-p', '5432', '-q']);
  });

  it('never omits -h, so it cannot fall back to the Unix socket', () => {
    expect(pgIsReadyArgs({ PGHOST: '' })).toContain('-h');
    expect(pgIsReadyArgs({ PGHOST: '' })).not.toContain('');
  });

  it('matches the host and port CI probed before the fix', () => {
    // ci.yml sets PGHOST=localhost and no PGPORT; the old CI command was
    // `pg_isready -h localhost -q`, whose port defaulted to 5432.
    expect(pgIsReadyArgs({ PGHOST: 'localhost' })).toEqual([
      '-h',
      'localhost',
      '-p',
      '5432',
      '-q',
    ]);
  });

  it('honors PGHOST and PGPORT overrides', () => {
    expect(pgIsReadyArgs({ PGHOST: '127.0.0.1', PGPORT: '5433' })).toEqual([
      '-h',
      '127.0.0.1',
      '-p',
      '5433',
      '-q',
    ]);
  });
});

describe('postgresNotRunningMessage', () => {
  it('keeps the CI message unchanged', () => {
    expect(postgresNotRunningMessage(true, {})).toBe(
      'PostgreSQL service is not running.',
    );
  });

  it('names the probed address locally and no longer suggests Postgres 17', () => {
    const message = postgresNotRunningMessage(false, {});
    expect(message).toContain('localhost:5432');
    expect(message).toContain('Postgres 18');
    expect(message).not.toContain('postgresql@17');
  });
});
