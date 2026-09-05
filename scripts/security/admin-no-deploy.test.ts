/**
 * admin-no-deploy.test.ts - the tripwire behind D74: `apps/admin` is a
 * local-only tool and no deploy path for it may exist or be added silently
 * (milestone requirement R3).
 *
 * Three assertions over the LIVE tree:
 *   1. no file under `.github/workflows/` (every file, every extension,
 *      recursively) names `apps/admin` or `@my-eb-app/admin`. Scanning only
 *      `deploy-*.yml` would let a step in `ci.yml` through, so the listing is
 *      unfiltered;
 *   2. `apps/admin/Dockerfile` does not exist;
 *   3. `apps/admin/package.json`, once it exists, has no script whose name
 *      starts with `deploy`.
 *
 * The workflow listing must be readable and non-empty, or the test FAILS: a
 * check that cannot see is not green. Each rule is also fed a synthetic
 * offending input through the pure function it relies on, so a rule that
 * stopped matching would show here before it showed as a silent pass.
 *
 * The admin suite reaches CI through the root `test:admin` script; the
 * workflow step that runs it names only that script, which is why this test
 * can hold the literal names as forbidden. The last block below runs that
 * literal script in a throwaway workspace and proves it exits 0 while the
 * admin package is absent (turbo errors on an exact `--filter` that matches
 * nothing, so the script must use a glob), runs the package's tests once it
 * exists, and fails when they fail: removing `apps/admin` (D74's rollback)
 * must never break CI through the root script, and its presence must never
 * be a silent no-op.
 *
 * Runner: bun test (root `test:harness`, which the loop gate's G2 leg runs).
 */
import { describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import {
  findDeployScripts,
  findWorkflowMentions,
  readFileTree,
  type FileEntry,
} from './app-boundaries';

const REPO_ROOT = join(import.meta.dir, '../..');
const WORKFLOWS = join(REPO_ROOT, '.github/workflows');
const ADMIN = join(REPO_ROOT, 'apps/admin');
const FORBIDDEN_NAMES = ['apps/admin', '@my-eb-app/admin'];

describe('R3: apps/admin has no deploy path', () => {
  test('.github/workflows/ is readable and lists at least one file', () => {
    const files = readFileTree(WORKFLOWS);
    expect(files.length).toBeGreaterThan(0);
  });

  test('no workflow file names apps/admin or @my-eb-app/admin', () => {
    const files = readFileTree(WORKFLOWS);
    const hits = findWorkflowMentions(files, FORBIDDEN_NAMES);
    expect(hits.map((h) => `${h.path}:${h.line} ${h.reason}`)).toEqual([]);
  });

  test('apps/admin/Dockerfile does not exist', () => {
    expect(existsSync(join(ADMIN, 'Dockerfile'))).toBe(false);
  });

  test('apps/admin/package.json (when present) has no deploy* script', () => {
    const pkgPath = join(ADMIN, 'package.json');
    if (!existsSync(pkgPath)) return; // A.1 creates it; the rule applies from then on.
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      scripts?: Record<string, string>;
    };
    expect(findDeployScripts(pkg)).toEqual([]);
  });
});

describe('self-check: the rules still bite', () => {
  test('a workflow step naming the admin package is a hit, with its line', () => {
    const files: FileEntry[] = [
      {
        path: '.github/workflows/deploy-admin.yml',
        content: [
          'name: Deploy admin',
          'steps:',
          '  - run: bun run build --filter=@my-eb-app/admin',
          '  - run: docker build -f apps/admin/Dockerfile .',
        ].join('\n'),
      },
    ];
    const hits = findWorkflowMentions(files, FORBIDDEN_NAMES);
    expect(hits).toEqual([
      {
        path: '.github/workflows/deploy-admin.yml',
        line: 3,
        match: '@my-eb-app/admin',
        reason: 'mentions @my-eb-app/admin',
      },
      {
        path: '.github/workflows/deploy-admin.yml',
        line: 4,
        match: 'apps/admin',
        reason: 'mentions apps/admin',
      },
    ]);
  });

  test('a clean workflow file is not a hit', () => {
    const files: FileEntry[] = [
      {
        path: '.github/workflows/ci.yml',
        content: '  - name: Admin unit tests\n    run: bun run test:admin\n',
      },
    ];
    expect(findWorkflowMentions(files, FORBIDDEN_NAMES)).toEqual([]);
  });

  test('every script named deploy* is reported; others are not', () => {
    expect(
      findDeployScripts({
        scripts: {
          build: 'next build',
          deploy: './deploy.sh',
          'deploy:staging': './deploy.sh staging',
          predeploy: 'echo no',
        },
      }),
    ).toEqual(['deploy', 'deploy:staging']);
    expect(findDeployScripts({})).toEqual([]);
  });

  test('an empty workflow directory lists zero files (so the live test would fail)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'no-workflows-'));
    try {
      expect(readFileTree(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('an unreadable workflow directory throws (so the live test would fail)', () => {
    expect(() => readFileTree(join(WORKFLOWS, 'does-not-exist'))).toThrow();
  });
});

describe('the root test:admin script tolerates the admin workspace being absent', () => {
  const rootPkg = JSON.parse(
    readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'),
  ) as { scripts: Record<string, string>; packageManager: string };
  const script = rootPkg.scripts['test:admin'];

  /**
   * A throwaway workspace whose root carries the LITERAL root script (same
   * quoting, same turbo), run through `bun run` exactly as CI runs it, so the
   * assertions are about the committed command and not a copy of it.
   */
  function runInWorkspace(adminPkg?: { scripts: Record<string, string> }) {
    const dir = mkdtempSync(join(tmpdir(), 'test-admin-script-'));
    try {
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({
          name: 'probe',
          private: true,
          workspaces: ['apps/*'],
          packageManager: rootPkg.packageManager,
          scripts: { 'test:admin': script },
        }),
      );
      writeFileSync(
        join(dir, 'turbo.json'),
        JSON.stringify({ tasks: { test: {} } }),
      );
      if (adminPkg) {
        mkdirSync(join(dir, 'apps/admin'), { recursive: true });
        writeFileSync(
          join(dir, 'apps/admin/package.json'),
          JSON.stringify({
            name: '@my-eb-app/admin',
            private: true,
            ...adminPkg,
          }),
        );
      }
      const result = Bun.spawnSync({
        cmd: [process.execPath, 'run', 'test:admin'],
        cwd: dir,
        env: {
          ...process.env,
          PATH: `${join(REPO_ROOT, 'node_modules/.bin')}${delimiter}${process.env.PATH ?? ''}`,
        },
        stdout: 'pipe',
        stderr: 'pipe',
      });
      return {
        exitCode: result.exitCode,
        output: `${result.stdout.toString()}${result.stderr.toString()}`,
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test('the script is a turbo test run filtered by a package-name glob', () => {
    // An exact name (`--filter=@my-eb-app/admin`) makes turbo exit 1 with
    // "No package found" while the workspace is absent; only a glob runs
    // "0 packages" and exits 0.
    expect(script).toBe("turbo run test --filter='@my-eb-app/admin*'");
  });

  test('exits 0 and runs nothing while apps/admin does not exist', () => {
    const { exitCode, output } = runInWorkspace();
    expect(output).toContain('Running test in 0 packages');
    expect(exitCode).toBe(0);
  });

  test('runs the admin test script once apps/admin exists', () => {
    const { exitCode, output } = runInWorkspace({
      scripts: { test: 'echo admin-suite-ran' },
    });
    expect(output).toContain('Running test in 1 packages');
    expect(output).toContain('admin-suite-ran');
    expect(exitCode).toBe(0);
  });

  test('fails when the admin test script fails', () => {
    const { exitCode } = runInWorkspace({ scripts: { test: 'exit 3' } });
    expect(exitCode).not.toBe(0);
  });
});
