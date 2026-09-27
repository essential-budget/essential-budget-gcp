/**
 * postgres-ready.test.ts - pins the dev scripts' Postgres check to TCP.
 *
 * Two earlier checks failed against the local Postgres 18 Docker server
 * while it was up and accepting connections: a bare `pg_isready -q` probed
 * the Unix socket, which Docker does not provide (D-145), and `dev.sh`'s
 * `pgrep -x postgres` looked for a host process that lives inside the Docker
 * VM (D-156), then tried to brew-start a Postgres 17 that is not installed.
 *
 * The pg_isready cases run the helper against a shim that records its
 * arguments, on a PATH holding only the shim, so they pass whether or not
 * Postgres (or pg_isready) exists on the machine. The fallback cases hide
 * pg_isready entirely and point the helper at a real TCP listener.
 *
 * Runner: bun test (root `test:harness`).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';

const DEV_DIR = resolve(import.meta.dir);
const HELPER = join(DEV_DIR, 'postgres-ready.sh');

let shimDir: string;
let emptyDir: string;
let argsFile: string;

beforeAll(() => {
  shimDir = mkdtempSync(join(tmpdir(), 'pg-ready-shim-'));
  emptyDir = mkdtempSync(join(tmpdir(), 'pg-ready-empty-'));
  argsFile = join(shimDir, 'args');
  // Records its argv and exits with $SHIM_EXIT, like pg_isready's 0/2.
  writeFileSync(
    join(shimDir, 'pg_isready'),
    `#!/bin/bash\necho "$*" > "${argsFile}"\nexit "\${SHIM_EXIT:-0}"\n`,
  );
  chmodSync(join(shimDir, 'pg_isready'), 0o755);
});

afterAll(() => {
  rmSync(shimDir, { recursive: true, force: true });
  rmSync(emptyDir, { recursive: true, force: true });
});

/** Sources the helper in a clean env and runs one of its functions. */
async function runHelper(
  fn: 'postgres_ready' | 'postgres_target',
  env: Record<string, string>,
): Promise<{ code: number; stdout: string }> {
  const proc = Bun.spawn(['/bin/bash', '-c', `source "$0"; ${fn}`, HELPER], {
    env,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const stdout = await new Response(proc.stdout).text();
  return { code: await proc.exited, stdout: stdout.trim() };
}

describe('postgres_ready with pg_isready on PATH', () => {
  test('probes TCP on localhost:5432 when no PG variables are set', async () => {
    const { code } = await runHelper('postgres_ready', { PATH: shimDir });
    expect(code).toBe(0);
    expect(readFileSync(argsFile, 'utf8').trim()).toBe(
      '-h localhost -p 5432 -q',
    );
  });

  test('honors PGHOST and PGPORT', async () => {
    await runHelper('postgres_ready', {
      PATH: shimDir,
      PGHOST: '127.0.0.1',
      PGPORT: '5433',
    });
    expect(readFileSync(argsFile, 'utf8').trim()).toBe(
      '-h 127.0.0.1 -p 5433 -q',
    );
  });

  test('reports not ready when pg_isready gets no response', async () => {
    const { code } = await runHelper('postgres_ready', {
      PATH: shimDir,
      SHIM_EXIT: '2',
    });
    expect(code).not.toBe(0);
  });
});

describe('postgres_ready without pg_isready', () => {
  test('is ready when something accepts on the port', async () => {
    const server = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: { data() {} },
    });
    try {
      const { code } = await runHelper('postgres_ready', {
        PATH: emptyDir,
        PGHOST: '127.0.0.1',
        PGPORT: String(server.port),
      });
      expect(code).toBe(0);
    } finally {
      server.stop(true);
    }
  });

  test('is not ready when nothing listens on the port', async () => {
    // Bind then release a port so it is known to be closed.
    const server = Bun.listen({
      hostname: '127.0.0.1',
      port: 0,
      socket: { data() {} },
    });
    const port = server.port;
    server.stop(true);
    const { code } = await runHelper('postgres_ready', {
      PATH: emptyDir,
      PGHOST: '127.0.0.1',
      PGPORT: String(port),
    });
    expect(code).not.toBe(0);
  });
});

test('postgres_target names the probed address', async () => {
  expect((await runHelper('postgres_target', { PATH: emptyDir })).stdout).toBe(
    'localhost:5432',
  );
});

describe('dev scripts use the helper', () => {
  const read = (name: string) => readFileSync(join(DEV_DIR, name), 'utf8');

  test('dev.sh checks with postgres_ready, not pgrep or a brew start', () => {
    const src = read('dev.sh');
    expect(src).toContain('source "$SCRIPT_DIR/postgres-ready.sh"');
    expect(src).toContain('if postgres_ready; then');
    expect(src).not.toMatch(/pgrep -x "?postgres/);
    expect(src).not.toMatch(/brew services start postgresql/);
  });

  test('loop-infra-up.sh checks with postgres_ready', () => {
    const src = read('loop-infra-up.sh');
    expect(src).toContain('source "$ROOT/scripts/dev/postgres-ready.sh"');
    expect(src).toContain('postgres_ready');
    expect(src).not.toContain('pg_isready');
  });
});
