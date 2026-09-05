/**
 * admin-no-deploy.test.ts - the tripwire behind D74: `apps/admin` is a
 * local-only tool and no deploy path for it may exist or be added silently
 * (milestone requirement R3).
 *
 * Three assertions over the LIVE tree:
 *   1. no file under `.github/workflows/` (every file, every extension,
 *      recursively) names `apps/admin` or the package `@my-eb-app/admin`.
 *      Scanning only `deploy-*.yml` would let a step in `ci.yml` through, so
 *      the listing is unfiltered. The package name is matched at a name
 *      boundary: `@my-eb-app/admin-shared` (the staff-side schema package
 *      the backend image and CI build, support tickets A1 Amendment A1 #2)
 *      is a different workspace and not a hit, while `@my-eb-app/admin`
 *      followed by anything that cannot continue a package name (end of
 *      line, a quote, a space, the `*` of a glob) still is;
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
 * can hold the literal names as forbidden. A later block runs that literal
 * script in a throwaway workspace and proves it exits 0 while the admin
 * package is absent (turbo errors on an exact `--filter` that matches
 * nothing, so the script must use a glob), runs the package's tests once it
 * exists, and fails when they fail: removing `apps/admin` (D74's rollback)
 * must never break CI through the root script, and its presence must never
 * be a silent no-op. The root `dev:admin` script (the "from the repository
 * root" way to start the app in docs/admin/admin-app.md) gets the same
 * treatment: it must reach the admin package's `dev` script, and no other
 * script of that package.
 *
 * The glob also selects `@my-eb-app/admin-shared` (packages/admin-shared,
 * the staff-side schema package the backend depends on; support tickets
 * A1). That is load-bearing: the CI "Admin unit tests" step is the ONLY
 * place that package's vitest suite runs in CI (the unit-tests job names
 * every other workspace one by one), so a `test:admin` that stopped
 * matching `admin-shared` would drop the suite from CI without a red step.
 * A block below dry-runs the LITERAL root scripts on the live tree (turbo
 * `--dry=json`, the same command CI runs) and fails unless the task list
 * holds `@my-eb-app/admin-shared#test` and `#build` (and `#dev` for
 * `dev:admin`, which docs/admin/admin-app.md says starts its `tsc --watch`).
 *
 * The last block reads docs/admin/admin-app.md itself (requirement R14: an
 * operator follows the doc and finds no missing step): every `bun run`
 * command in its "from the repository root" block must name a root script,
 * and `--filter` may only ride on a `turbo run` script. A D.1 review found
 * the doc opening with `bun run dev --filter=@my-eb-app/admin`, which ran
 * the whole product stack (`dev.sh` ignores the flag) and never the admin
 * app; this check is what would have caught it.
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
  findForbiddenContent,
  findUnresolvedRootCommands,
  readFileTree,
  type ContentPattern,
  type FileEntry,
} from './app-boundaries';

const REPO_ROOT = join(import.meta.dir, '../..');
const WORKFLOWS = join(REPO_ROOT, '.github/workflows');
const ADMIN = join(REPO_ROOT, 'apps/admin');
const ADMIN_DOC = 'docs/admin/admin-app.md';
/**
 * `apps/admin` as plain text; the package name only where it ends (a package
 * name continues with `[A-Za-z0-9._-]`, so `@my-eb-app/admin-shared` is a
 * different name and `@my-eb-app/admin*` is still the admin package).
 */
const FORBIDDEN_NAMES: ContentPattern[] = [
  'apps/admin',
  /@my-eb-app\/admin(?![A-Za-z0-9._-])/,
];

const rootPkg = JSON.parse(
  readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'),
) as { scripts: Record<string, string>; packageManager: string };

interface ProbePackage {
  /** Workspace-relative directory, e.g. `apps/admin`. */
  dir: string;
  name: string;
  scripts: Record<string, string>;
}

/**
 * `bun run <scriptName> [...args]` in `cwd`, the way CI and the operator run
 * a root script, with the repo's own turbo on PATH so a throwaway workspace
 * runs the same binary the live tree does.
 */
function runBunScript(cwd: string, scriptName: string, args: string[] = []) {
  const result = Bun.spawnSync({
    cmd: [process.execPath, 'run', scriptName, ...args],
    cwd,
    env: {
      ...process.env,
      PATH: `${join(REPO_ROOT, 'node_modules/.bin')}${delimiter}${process.env.PATH ?? ''}`,
    },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const stdout = result.stdout.toString();
  const stderr = result.stderr.toString();
  return { exitCode: result.exitCode, stdout, output: `${stdout}${stderr}` };
}

/**
 * A throwaway workspace whose root carries the script `script` under
 * `scriptName` (same quoting, same turbo) and a turbo.json declaring only
 * `task`, holding `packages` (each with the given scripts), run through
 * `bun run` with `args` appended.
 */
function runScriptInWorkspace(probe: {
  scriptName: string;
  script: string;
  task: string;
  packages: ProbePackage[];
  args?: string[];
}) {
  const dir = mkdtempSync(join(tmpdir(), 'root-script-probe-'));
  try {
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({
        name: 'probe',
        private: true,
        workspaces: ['apps/*', 'packages/*'],
        packageManager: rootPkg.packageManager,
        scripts: { [probe.scriptName]: probe.script },
      }),
    );
    writeFileSync(
      join(dir, 'turbo.json'),
      JSON.stringify({ tasks: { [probe.task]: { cache: false } } }),
    );
    for (const pkg of probe.packages) {
      mkdirSync(join(dir, pkg.dir), { recursive: true });
      writeFileSync(
        join(dir, pkg.dir, 'package.json'),
        JSON.stringify({ name: pkg.name, private: true, scripts: pkg.scripts }),
      );
    }
    return runBunScript(dir, probe.scriptName, probe.args);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The LITERAL root script `scriptName` (the committed command, not a copy)
 * in a throwaway workspace. With `adminPkg` the workspace holds an
 * `apps/admin` package with those scripts; without it the admin package is
 * absent (D74's rollback).
 */
function runRootScriptInWorkspace(
  scriptName: string,
  task: string,
  adminPkg?: { scripts: Record<string, string> },
) {
  return runScriptInWorkspace({
    scriptName,
    script: rootPkg.scripts[scriptName],
    task,
    packages: adminPkg
      ? [{ dir: 'apps/admin', name: '@my-eb-app/admin', ...adminPkg }]
      : [],
  });
}

/**
 * The task ids in one turbo `--dry=json` document (turbo prints exactly one
 * on stdout; bun forwards the flag to the script's command line). Throws on
 * anything that is not that document, so a broken script is a failing
 * test, never an empty list that passes.
 */
function taskIdsFromDryRun(stdout: string): string[] {
  const parsed = JSON.parse(stdout) as { tasks: { taskId: string }[] };
  return parsed.tasks.map((t) => t.taskId).sort();
}

/** What turbo would run for the LITERAL root script on the live tree. */
function dryRunRootScriptTaskIds(scriptName: string): string[] {
  const { exitCode, stdout, output } = runBunScript(REPO_ROOT, scriptName, [
    '--dry=json',
  ]);
  if (exitCode !== 0) {
    throw new Error(
      `bun run ${scriptName} --dry=json exited ${exitCode}: ${output}`,
    );
  }
  return taskIdsFromDryRun(stdout);
}

describe('R3: apps/admin has no deploy path', () => {
  test('.github/workflows/ is readable and lists at least one file', () => {
    const files = readFileTree(WORKFLOWS);
    expect(files.length).toBeGreaterThan(0);
  });

  test('no workflow file names apps/admin or @my-eb-app/admin', () => {
    const files = readFileTree(WORKFLOWS);
    const hits = findForbiddenContent(files, FORBIDDEN_NAMES);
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
    const hits = findForbiddenContent(files, FORBIDDEN_NAMES);
    expect(hits).toEqual([
      {
        path: '.github/workflows/deploy-admin.yml',
        line: 3,
        match: '@my-eb-app/admin',
        reason: 'matches /@my-eb-app\\/admin(?![A-Za-z0-9._-])/',
      },
      {
        path: '.github/workflows/deploy-admin.yml',
        line: 4,
        match: 'apps/admin',
        reason: 'mentions apps/admin',
      },
    ]);
  });

  test('the admin package name is a hit at every boundary a workflow can write it', () => {
    const lines = [
      "run: turbo run build --filter='@my-eb-app/admin'",
      'run: turbo run build --filter=@my-eb-app/admin',
      "run: turbo run build --filter='@my-eb-app/admin*'",
      'run: turbo run build --filter="@my-eb-app/admin" --force',
    ];
    for (const line of lines) {
      const hits = findForbiddenContent(
        [{ path: '.github/workflows/x.yml', content: line }],
        FORBIDDEN_NAMES,
      );
      expect(hits.map((h) => h.match)).toEqual(['@my-eb-app/admin']);
    }
  });

  test('the staff-side schema package @my-eb-app/admin-shared is a different name and not a hit', () => {
    const files: FileEntry[] = [
      {
        path: '.github/workflows/ci.yml',
        content:
          'run: bun run build --filter=@my-eb-app/shared --filter=@my-eb-app/admin-shared --filter=@eb-app/sse-server\n',
      },
    ];
    expect(findForbiddenContent(files, FORBIDDEN_NAMES)).toEqual([]);
  });

  test('a clean workflow file is not a hit', () => {
    const files: FileEntry[] = [
      {
        path: '.github/workflows/ci.yml',
        content: '  - name: Admin unit tests\n    run: bun run test:admin\n',
      },
    ];
    expect(findForbiddenContent(files, FORBIDDEN_NAMES)).toEqual([]);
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
  const script = rootPkg.scripts['test:admin'];

  test('the script is a turbo test run filtered by a package-name glob', () => {
    // An exact name (`--filter=@my-eb-app/admin`) makes turbo exit 1 with
    // "No package found" while the workspace is absent; only a glob runs
    // "0 packages" and exits 0.
    expect(script).toBe("turbo run test --filter='@my-eb-app/admin*'");
  });

  test('exits 0 and runs nothing while apps/admin does not exist', () => {
    const { exitCode, output } = runRootScriptInWorkspace('test:admin', 'test');
    expect(output).toContain('Running test in 0 packages');
    expect(exitCode).toBe(0);
  });

  test('runs the admin test script once apps/admin exists', () => {
    const { exitCode, output } = runRootScriptInWorkspace(
      'test:admin',
      'test',
      { scripts: { test: 'echo admin-suite-ran' } },
    );
    expect(output).toContain('Running test in 1 packages');
    expect(output).toContain('admin-suite-ran');
    expect(exitCode).toBe(0);
  });

  test('fails when the admin test script fails', () => {
    const { exitCode } = runRootScriptInWorkspace('test:admin', 'test', {
      scripts: { test: 'exit 3' },
    });
    expect(exitCode).not.toBe(0);
  });
});

describe('the root dev:admin script starts the admin workspace and no other script of it', () => {
  const script = rootPkg.scripts['dev:admin'];

  test('the script is a turbo dev run filtered by the same package-name glob', () => {
    // The same glob as test:admin, for the same reason: the script must
    // survive apps/admin being removed (D74's rollback) without erroring.
    expect(script).toBe("turbo run dev --filter='@my-eb-app/admin*'");
  });

  test('exits 0 and runs nothing while apps/admin does not exist', () => {
    const { exitCode, output } = runRootScriptInWorkspace('dev:admin', 'dev');
    expect(output).toContain('Running dev in 0 packages');
    expect(exitCode).toBe(0);
  });

  test('runs the admin dev script, and no other admin script, once apps/admin exists', () => {
    const { exitCode, output } = runRootScriptInWorkspace('dev:admin', 'dev', {
      scripts: { dev: 'echo admin-dev-ran', build: 'echo admin-build-ran' },
    });
    expect(output).toContain('Running dev in 1 packages');
    expect(output).toContain('admin-dev-ran');
    expect(output).not.toContain('admin-build-ran');
    expect(exitCode).toBe(0);
  });
});

describe('the admin* glob selects packages/admin-shared on the live tree', () => {
  // The CI "Admin unit tests" step (`bun run test:admin`) is the only CI
  // step that runs the admin-shared vitest suite, so the glob losing that
  // package must be a red test here, not a quiet drop from CI. `--dry=json`
  // lists what turbo would run without running it (the throwaway-workspace
  // tests above cover the exit codes and the actual execution).
  test('test:admin runs @my-eb-app/admin-shared#test after its build, beside the admin app', () => {
    const taskIds = dryRunRootScriptTaskIds('test:admin');
    expect(taskIds).toContain('@my-eb-app/admin-shared#test');
    expect(taskIds).toContain('@my-eb-app/admin-shared#build');
    expect(taskIds).toContain('@my-eb-app/admin#test');
    // `test` dependsOn `build`, `build` on `^build`: the shared package the
    // staff-side schemas import from is built first.
    expect(taskIds).toContain('@my-eb-app/shared#build');
  });

  test('dev:admin starts @my-eb-app/admin-shared#dev (tsc --watch) beside the admin app', () => {
    const taskIds = dryRunRootScriptTaskIds('dev:admin');
    expect(taskIds).toContain('@my-eb-app/admin-shared#dev');
    expect(taskIds).toContain('@my-eb-app/admin#dev');
  });

  // Both self-checks run in a throwaway workspace that holds BOTH packages,
  // through the same probe the exit-code tests use, so the live assertions
  // above are green because turbo selected the package, not by construction.
  const bothPackages: ProbePackage[] = [
    {
      dir: 'apps/admin',
      name: '@my-eb-app/admin',
      scripts: { test: 'echo admin-suite-ran' },
    },
    {
      dir: 'packages/admin-shared',
      name: '@my-eb-app/admin-shared',
      scripts: { test: 'echo admin-shared-suite-ran' },
    },
  ];

  test('self-check: the committed glob selects both packages in a workspace that holds both', () => {
    const { exitCode, stdout } = runScriptInWorkspace({
      scriptName: 'test:admin',
      script: rootPkg.scripts['test:admin'],
      task: 'test',
      packages: bothPackages,
      args: ['--dry=json'],
    });
    expect(exitCode).toBe(0);
    expect(taskIdsFromDryRun(stdout)).toEqual([
      '@my-eb-app/admin#test',
      '@my-eb-app/admin-shared#test',
    ]);
  });

  test('self-check: the exact admin name is the silent drop the live test exists to catch', () => {
    // A narrowed `--filter=@my-eb-app/admin` on a tree where apps/admin
    // exists is not an error: turbo exits 0, runs the admin app's suite,
    // and never lists admin-shared. Nothing in CI would go red; only the
    // live-tree assertion above would.
    const { exitCode, stdout } = runScriptInWorkspace({
      scriptName: 'test:admin',
      script: "turbo run test --filter='@my-eb-app/admin'",
      task: 'test',
      packages: bothPackages,
      args: ['--dry=json'],
    });
    expect(exitCode).toBe(0);
    expect(taskIdsFromDryRun(stdout)).toEqual(['@my-eb-app/admin#test']);
  });
});

describe('R14: the root commands docs/admin/admin-app.md gives the operator resolve', () => {
  const doc: FileEntry = {
    path: ADMIN_DOC,
    content: readFileSync(join(REPO_ROOT, ADMIN_DOC), 'utf8'),
  };

  test('the doc has a "from the repository root" bash block with bun run commands', () => {
    // A check that sees no commands is not green: the marker line and at
    // least one `bun run` must be there for the next test to mean anything.
    expect(doc.content).toContain('# from the repository root');
    expect(doc.content).toMatch(/^bun run dev:admin\b/m);
  });

  test('every root command names a root script, and --filter only rides on turbo', () => {
    const hits = findUnresolvedRootCommands(doc, rootPkg.scripts);
    expect(hits.map((h) => `${h.path}:${h.line} ${h.reason}`)).toEqual([]);
  });

  test('self-check: the exact command the review caught is a hit, with its line', () => {
    const scripts = {
      dev: './scripts/dev/dev.sh --multi',
      build: 'turbo run build',
    };
    const synthetic: FileEntry = {
      path: 'doc.md',
      content: [
        'Intro.',
        '```bash',
        '# from the repository root',
        'bun run dev --filter=@my-eb-app/admin     # http://localhost:3100',
        'bun run build --filter=@my-eb-app/admin   # fine: turbo',
        'bun run nope',
        '```',
        '```bash',
        'bun run dev --filter=ignored   # no marker: a workspace-local block',
        '```',
      ].join('\n'),
    };
    expect(findUnresolvedRootCommands(synthetic, scripts)).toEqual([
      {
        path: 'doc.md',
        line: 4,
        match: 'bun run dev --filter=@my-eb-app/admin',
        reason:
          '--filter passed to root script dev, which is not a turbo run (./scripts/dev/dev.sh --multi)',
      },
      {
        path: 'doc.md',
        line: 6,
        match: 'bun run nope',
        reason: 'no root script named nope',
      },
    ]);
  });

  test('self-check: a marked block whose commands all resolve is clean', () => {
    const synthetic: FileEntry = {
      path: 'doc.md',
      content:
        '```bash\n# from the repository root\nbun run dev:admin\nbun run build --filter=x\n```\n',
    };
    expect(
      findUnresolvedRootCommands(synthetic, {
        'dev:admin': "turbo run dev --filter='@my-eb-app/admin*'",
        build: 'turbo run build',
      }),
    ).toEqual([]);
  });
});
