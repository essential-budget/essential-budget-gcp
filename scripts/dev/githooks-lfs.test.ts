/**
 * githooks-lfs.test.ts - proves the repo-tracked hooks in .githooks/ run
 * their gates in order and hand the Git LFS work to git-lfs correctly, under
 * core.hooksPath.
 *
 * The failure this guards against is silent. `git lfs install` cannot write
 * its hooks here (core.hooksPath points at the tracked .githooks/, whose
 * pre-push already carries the SQL security scan and the test suites), so
 * the LFS calls are merged into those files by hand. If pre-push ever
 * consumes the ref list on stdin before forwarding it (the old `while read`
 * loop did exactly that), `git lfs pre-push` receives an empty list, the
 * push succeeds, and the remote ends up with pointer files that have no
 * objects behind them. No CI job reads the PNG bytes, so nothing else would
 * notice.
 *
 * pre-push also runs CI's backend unit command, the critical-path e2e suite,
 * and the backend integration suite. The last two do not run in CI. These cases
 * pin the order (scan, suites, upload), that a failing suite refuses the push
 * before anything uploads, and the docs-only skip: a push whose commits
 * change only the paths ci.yml ignores runs the scan and the upload but not
 * the suites. The skip cases use real commits in a throwaway repository
 * because the hook resolves the pushed range with `git diff`.
 *
 * The hooks run against shims on a PATH that holds ONLY the shim directory:
 * a `bun` that records its arguments, a `git` that records `lfs ...`
 * subcommands (arguments and stdin) and execs the real git for everything
 * else (the hook's first line is `git rev-parse --show-toplevel`), symlinks
 * to the plain utilities the hooks use (`cat`, `dirname`, `grep`), and, when
 * the case says git-lfs is installed, a `git-lfs` stub for `command -v` to
 * find. Narrowing PATH this far is what lets the "git-lfs absent" case pass
 * on a machine (or a CI runner) that has git-lfs in /usr/bin.
 *
 * Runner: bun test (root `test:harness`).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO_ROOT = join(import.meta.dir, '../..');
const HOOKS_DIR = join(REPO_ROOT, '.githooks');
const LFS_HOOKS = ['pre-push', 'post-checkout', 'post-commit', 'post-merge'];

// Resolved ONCE, before any case narrows PATH to the shim directory.
const REAL_GIT = Bun.which('git');
const REAL_BASH = Bun.which('bash');
/** Plain utilities the hooks call; symlinked into every shim directory. */
const PASSTHROUGH_UTILITIES = ['cat', 'dirname', 'grep'] as const;
const REAL_UTILITIES = Object.fromEntries(
  PASSTHROUGH_UTILITIES.map((name) => [name, Bun.which(name)]),
) as Record<(typeof PASSTHROUGH_UTILITIES)[number], string | null>;

const ZERO_SHA = '0'.repeat(40);
const REMOTE_URL = 'https://github.com/eb-app/my-eb-app.git';
// Two refs, NO trailing newline: git-lfs tolerates that, and it is the shape
// `"$(cat)"` produces, so the replay must survive it unchanged. The SHAs are
// not commits in any repository, so the hook cannot resolve the pushed range
// and must fall back to running the suites.
const TWO_REFS =
  `refs/heads/feature/a ${'a'.repeat(40)} refs/heads/feature/a ${'b'.repeat(40)}\n` +
  `refs/heads/feature/b ${'c'.repeat(40)} refs/heads/feature/b ${ZERO_SHA}`;
const ONLY_DELETES = `refs/heads/gone ${ZERO_SHA} refs/heads/gone ${'d'.repeat(40)}\n`;

/** The bun scripts pre-push runs, in order, for a push that changes code. */
const SCAN = 'run security:scan-sql';
const BACKEND_UNIT = 'run test:backend';
const E2E_CRITICAL = 'run test:e2e:critical';
const INTEGRATION = 'run test:integration';
const FULL_GATE_LOG = `${SCAN}\n${BACKEND_UNIT}\n${INTEGRATION}\n${E2E_CRITICAL}\n`;

let root: string;
let seq = 0;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'githooks-lfs-'));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

interface Shims {
  bin: string;
  /** One line per `bun` invocation: its arguments joined by spaces. */
  bunLog: string;
  /** Working directory and process-isolation flag for each bun invocation. */
  bunContextLog: string;
  /** One line per `git lfs ...` invocation: its arguments joined by spaces. */
  lfsArgsLog: string;
  /** The stdin the last `git lfs ...` invocation received, verbatim. */
  lfsStdinLog: string;
}

function writeExecutable(path: string, body: string): void {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

/**
 * Build a shim directory for one case.
 * - gitLfsInstalled: whether `command -v git-lfs` should succeed and whether
 *   the git shim treats `lfs` as a known subcommand.
 * - failingBunScript: the one `bun` invocation (its arguments joined by
 *   spaces, e.g. SCAN) that exits 1; every other invocation exits 0.
 */
function makeShims(opts: {
  gitLfsInstalled: boolean;
  failingBunScript?: string;
}): Shims {
  const dir = join(root, `case-${seq++}`);
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const bunLog = join(dir, 'bun.log');
  const bunContextLog = join(dir, 'bun-context.log');
  const lfsArgsLog = join(dir, 'lfs-args.log');
  const lfsStdinLog = join(dir, 'lfs-stdin.log');

  const failing = opts.failingBunScript ?? '';
  writeExecutable(
    join(bin, 'bun'),
    `#!${REAL_BASH}\nprintf '%s\\n' "$*" >> '${bunLog}'\nprintf '%s|%s\\n' "$PWD" "\${PER_FILE_PROCESSES:-}" >> '${bunContextLog}'\n[ "$*" != '${failing}' ]\n`,
  );
  const lfsBranch = opts.gitLfsInstalled
    ? `printf '%s\\n' "$*" >> '${lfsArgsLog}'\n  cat > '${lfsStdinLog}'\n  exit 0`
    : `echo "git: 'lfs' is not a git command. See 'git --help'." >&2\n  exit 1`;
  writeExecutable(
    join(bin, 'git'),
    `#!${REAL_BASH}\nif [ "\${1:-}" = "lfs" ]; then\n  ${lfsBranch}\nfi\nexec '${REAL_GIT}' "$@"\n`,
  );
  for (const name of PASSTHROUGH_UTILITIES) {
    symlinkSync(REAL_UTILITIES[name]!, join(bin, name));
  }
  if (opts.gitLfsInstalled) {
    writeExecutable(join(bin, 'git-lfs'), `#!${REAL_BASH}\nexit 0\n`);
  }
  return { bin, bunLog, bunContextLog, lfsArgsLog, lfsStdinLog };
}

function runHook(
  hook: string,
  shims: Shims,
  args: string[],
  stdin = '',
  cwd = REPO_ROOT,
  extraEnv: Record<string, string> = {},
): { code: number; stdout: string; stderr: string } {
  // This file runs in GitHub Actions, where CI= and GITHUB_ACTIONS= are set.
  // pre-push no-ops in that case, so the local-path cases must strip them;
  // the CI-skip case puts them back via extraEnv.
  const { CI: _ci, GITHUB_ACTIONS: _gha, ...rest } = process.env;
  const r = Bun.spawnSync([REAL_BASH!, join(HOOKS_DIR, hook), ...args], {
    cwd,
    env: { ...rest, PATH: shims.bin, ...extraEnv },
    stdin: Buffer.from(stdin),
  });
  return {
    code: r.exitCode ?? -1,
    stdout: r.stdout.toString(),
    stderr: r.stderr.toString(),
  };
}

const readLog = (path: string): string | null =>
  existsSync(path) ? readFileSync(path, 'utf8') : null;

/** Run the real git in `cwd` with a fixed identity and no signing. */
function git(cwd: string, ...args: string[]): string {
  const r = Bun.spawnSync(
    [
      REAL_GIT!,
      '-c',
      'user.name=hooks-test',
      '-c',
      'user.email=hooks-test@example.invalid',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd },
  );
  if (r.exitCode !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${r.stderr.toString()}`);
  }
  return r.stdout.toString().trim();
}

/**
 * A throwaway repository with three commits, for the docs-only skip:
 *   base      src/app.ts, docs/guide.md, README.md
 *   docsOnly  base + edits to docs/guide.md and README.md only
 *   code      base + an edit to src/app.ts
 * docsOnly and code are siblings on top of base; no origin/main exists until
 * a case creates it.
 */
function makeRepo(): {
  dir: string;
  base: string;
  docsOnly: string;
  code: string;
} {
  const dir = join(root, `repo-${seq++}`);
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'docs'), { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  writeFileSync(join(dir, 'src/app.ts'), 'export const v = 1;\n');
  writeFileSync(join(dir, 'docs/guide.md'), '# Guide\n');
  writeFileSync(join(dir, 'README.md'), '# Readme\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');
  const base = git(dir, 'rev-parse', 'HEAD');

  writeFileSync(join(dir, 'docs/guide.md'), '# Guide\n\nMore.\n');
  writeFileSync(join(dir, 'README.md'), '# Readme\n\nMore.\n');
  git(dir, 'commit', '-q', '-am', 'docs only');
  const docsOnly = git(dir, 'rev-parse', 'HEAD');

  git(dir, 'checkout', '-q', base);
  writeFileSync(join(dir, 'src/app.ts'), 'export const v = 2;\n');
  git(dir, 'commit', '-q', '-am', 'code');
  const code = git(dir, 'rev-parse', 'HEAD');
  return { dir, base, docsOnly, code };
}

const pushLine = (local: string, remote: string): string =>
  `refs/heads/feature/x ${local} refs/heads/feature/x ${remote}\n`;

describe('hook files', () => {
  test('the shims this file relies on resolved', () => {
    expect(REAL_GIT).toBeTruthy();
    expect(REAL_BASH).toBeTruthy();
    for (const name of PASSTHROUGH_UTILITIES) {
      expect({ name, found: Boolean(REAL_UTILITIES[name]) }).toEqual({
        name,
        found: true,
      });
    }
  });

  test('postinstall sets core.hooksPath locally and leaves it unset when CI is set', () => {
    const pkg = JSON.parse(
      readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'),
    ) as { scripts: { postinstall: string } };
    const postinstall = pkg.scripts.postinstall;
    // Tripwire: a postinstall that always sets hooksPath re-enables the
    // deploy-mobile failure (pre-push runs integration tests, no redis).
    expect(postinstall).toContain('CI');
    expect(postinstall).toContain('GITHUB_ACTIONS');
    expect(postinstall).toContain('core.hooksPath');

    const runPostinstall = (
      envOverrides: Record<string, string | undefined>,
    ) => {
      const dir = join(root, `postinstall-${seq++}`);
      mkdirSync(dir);
      git(dir, 'init', '-q', '-b', 'main');
      const { CI: _ci, GITHUB_ACTIONS: _gha, ...rest } = process.env;
      const env: Record<string, string | undefined> = {
        ...rest,
        ...envOverrides,
      };
      const r = Bun.spawnSync(['bash', '-c', postinstall], { cwd: dir, env });
      expect({
        env: envOverrides,
        code: r.exitCode,
        stderr: r.stderr.toString(),
      }).toEqual({ env: envOverrides, code: 0, stderr: '' });
      return Bun.spawnSync(
        [REAL_GIT!, 'config', '--local', '--get', 'core.hooksPath'],
        { cwd: dir },
      );
    };

    const withCi = runPostinstall({ CI: 'true', GITHUB_ACTIONS: 'true' });
    expect(withCi.exitCode).not.toBe(0);
    expect(withCi.stdout.toString().trim()).toBe('');

    const local = runPostinstall({});
    expect(local.exitCode).toBe(0);
    expect(local.stdout.toString().trim()).toBe('.githooks');
  });

  test('every LFS hook exists, is executable, and is tracked as 100755', () => {
    for (const hook of LFS_HOOKS) {
      const path = join(HOOKS_DIR, hook);
      expect({ hook, exists: existsSync(path) }).toEqual({
        hook,
        exists: true,
      });
      expect({ hook, executable: (statSync(path).mode & 0o111) !== 0 }).toEqual(
        {
          hook,
          executable: true,
        },
      );
      // The mode git records is what every other clone gets; a hook that is
      // executable here but staged as 100644 silently never runs elsewhere.
      const staged = Bun.spawnSync(
        [REAL_GIT!, 'ls-files', '-s', '--', `.githooks/${hook}`],
        {
          cwd: REPO_ROOT,
        },
      )
        .stdout.toString()
        .trim();
      expect({ hook, mode: staged.split(' ')[0] }).toEqual({
        hook,
        mode: '100755',
      });
    }
  });
});

describe('shared backend unit command', () => {
  const build =
    'run build --filter=@my-eb-app/shared --filter=@my-eb-app/admin-shared --filter=@eb-app/sse-server';
  const unit = 'run test:unit';
  const pkg = JSON.parse(
    readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'),
  ) as {
    scripts: Record<string, string>;
  };

  test('CI calls the same root command as pre-push', () => {
    const workflow = readFileSync(
      join(REPO_ROOT, '.github/workflows/ci.yml'),
      'utf8',
    );
    const backendJob = workflow
      .split('  backend-tests:')[1]
      ?.split('  unit-tests:')[0];
    expect(backendJob).toContain(`run: bun ${BACKEND_UNIT}`);
    expect(pkg.scripts['test:backend']).toBeTruthy();
  });

  test.each(['', build, unit])(
    'builds dependencies before isolated tests and propagates failure: %s',
    (failingBunScript) => {
      const shims = makeShims({ gitLfsInstalled: true, failingBunScript });
      const cwd = join(root, `backend-command-${seq++}`);
      mkdirSync(join(cwd, 'apps/backend'), { recursive: true });
      const r = Bun.spawnSync([REAL_BASH!, '-c', pkg.scripts['test:backend']], {
        cwd,
        env: { ...process.env, PATH: shims.bin, PER_FILE_PROCESSES: '0' },
      });
      expect(r.exitCode).toBe(failingBunScript ? 1 : 0);
      expect(readLog(shims.bunLog)).toBe(
        failingBunScript === build ? `${build}\n` : `${build}\n${unit}\n`,
      );
      const contexts = readLog(shims.bunContextLog)!.trim().split('\n');
      expect(contexts[0]).toBe(`${realpathSync(cwd)}|0`);
      if (failingBunScript !== build) {
        expect(contexts[1]).toBe(
          `${realpathSync(join(cwd, 'apps/backend'))}|1`,
        );
      }
    },
  );
});

describe('pre-push', () => {
  test('runs the scan, then all suites, then forwards the SAME ref list to git lfs pre-push', () => {
    const shims = makeShims({ gitLfsInstalled: true });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], TWO_REFS);
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    // The scan first, by the exact script name the hook has always used,
    // then all three suites (the range behind these SHAs cannot be resolved,
    // so the hook must not skip them).
    expect(readLog(shims.bunLog)).toBe(FULL_GATE_LOG);
    // git lfs pre-push received the hook's own arguments (remote name, url)...
    expect(readLog(shims.lfsArgsLog)).toBe(
      `lfs pre-push origin ${REMOTE_URL}\n`,
    );
    // ...and the two-line ref list, byte for byte. A hook that consumed stdin
    // in its own loop first would hand git-lfs an empty string here.
    expect(readLog(shims.lfsStdinLog)).toBe(TWO_REFS);
  });

  test('runs the scan BEFORE everything else, so a refused push runs no suite and uploads nothing', () => {
    const shims = makeShims({ gitLfsInstalled: true, failingBunScript: SCAN });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], TWO_REFS);
    expect(r.code).not.toBe(0);
    expect(readLog(shims.bunLog)).toBe(`${SCAN}\n`);
    expect(readLog(shims.lfsArgsLog)).toBeNull();
  });

  test('a failing backend unit suite refuses the push before integration, e2e, and upload', () => {
    const shims = makeShims({
      gitLfsInstalled: true,
      failingBunScript: BACKEND_UNIT,
    });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], TWO_REFS);
    expect(r.code).not.toBe(0);
    expect(readLog(shims.bunLog)).toBe(`${SCAN}\n${BACKEND_UNIT}\n`);
    expect(readLog(shims.lfsArgsLog)).toBeNull();
  });

  test('a failing integration suite refuses the push before the e2e suite and the upload', () => {
    const shims = makeShims({
      gitLfsInstalled: true,
      failingBunScript: INTEGRATION,
    });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], TWO_REFS);
    expect(r.code).not.toBe(0);
    expect(readLog(shims.bunLog)).toBe(
      `${SCAN}\n${BACKEND_UNIT}\n${INTEGRATION}\n`,
    );
    expect(readLog(shims.lfsArgsLog)).toBeNull();
  });

  test('a failing e2e suite refuses the push before the upload', () => {
    const shims = makeShims({
      gitLfsInstalled: true,
      failingBunScript: E2E_CRITICAL,
    });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], TWO_REFS);
    expect(r.code).not.toBe(0);
    expect(readLog(shims.bunLog)).toBe(FULL_GATE_LOG);
    expect(readLog(shims.lfsArgsLog)).toBeNull();
  });

  test('a push that only deletes remote branches exits 0 without calling anything', () => {
    const shims = makeShims({ gitLfsInstalled: true });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], ONLY_DELETES);
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    expect(readLog(shims.bunLog)).toBeNull();
    expect(readLog(shims.lfsArgsLog)).toBeNull();
  });

  test('an empty ref list (nothing to push) exits 0 without calling anything', () => {
    const shims = makeShims({ gitLfsInstalled: true });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], '');
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    expect(readLog(shims.bunLog)).toBeNull();
    expect(readLog(shims.lfsArgsLog)).toBeNull();
  });

  test('CI= or GITHUB_ACTIONS= exits 0 without git-lfs, the scan, the suites, or the LFS upload', () => {
    for (const extraEnv of [
      { CI: 'true' },
      { GITHUB_ACTIONS: 'true' },
      { CI: 'true', GITHUB_ACTIONS: 'true' },
    ]) {
      // git-lfs absent: the CI check must run first, or this would exit 2.
      const shims = makeShims({ gitLfsInstalled: false });
      const r = runHook(
        'pre-push',
        shims,
        ['origin', REMOTE_URL],
        TWO_REFS,
        REPO_ROOT,
        extraEnv,
      );
      expect({ env: extraEnv, code: r.code, stderr: r.stderr }).toEqual({
        env: extraEnv,
        code: 0,
        stderr: '',
      });
      expect(r.stdout).toContain('CI environment detected');
      expect(readLog(shims.bunLog)).toBeNull();
      expect(readLog(shims.lfsArgsLog)).toBeNull();
    }
  });

  test('without git-lfs on PATH it exits 2 with OUR message and never runs the scan', () => {
    const shims = makeShims({ gitLfsInstalled: false });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], TWO_REFS);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('pre-push: git-lfs is not installed');
    expect(r.stderr).toContain('brew install git-lfs');
    // git-lfs's own snippet says to delete the pre-push file; ours must not,
    // because that would delete the SQL scan with it.
    expect(r.stderr).toContain('Do NOT delete or bypass this hook');
    expect(r.stderr).not.toMatch(/remove this hook|deleting the/);
    expect(readLog(shims.bunLog)).toBeNull();
    expect(readLog(shims.lfsArgsLog)).toBeNull();
  });
});

describe('pre-push docs-only skip (mirrors the paths-ignore list in ci.yml)', () => {
  test('a push whose commits change only ignored paths runs the scan and the upload, not the suites', () => {
    const repo = makeRepo();
    const shims = makeShims({ gitLfsInstalled: true });
    const refs = pushLine(repo.docsOnly, repo.base);
    const r = runHook(
      'pre-push',
      shims,
      ['origin', REMOTE_URL],
      refs,
      repo.dir,
    );
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    expect(r.stdout).toContain(
      'skipping the backend unit, integration, and e2e suites',
    );
    expect(readLog(shims.bunLog)).toBe(`${SCAN}\n`);
    expect(readLog(shims.lfsArgsLog)).toBe(
      `lfs pre-push origin ${REMOTE_URL}\n`,
    );
    // Replayed as `"$(cat)"` captured it: without the trailing newline.
    expect(readLog(shims.lfsStdinLog)).toBe(refs.replace(/\n$/, ''));
  });

  test('a push whose commits change code runs all suites', () => {
    const repo = makeRepo();
    const shims = makeShims({ gitLfsInstalled: true });
    const r = runHook(
      'pre-push',
      shims,
      ['origin', REMOTE_URL],
      pushLine(repo.code, repo.base),
      repo.dir,
    );
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    expect(readLog(shims.bunLog)).toBe(FULL_GATE_LOG);
  });

  test('one ignored-only ref and one code ref in the same push runs all suites', () => {
    const repo = makeRepo();
    const shims = makeShims({ gitLfsInstalled: true });
    const refs =
      pushLine(repo.docsOnly, repo.base) + pushLine(repo.code, repo.base);
    const r = runHook(
      'pre-push',
      shims,
      ['origin', REMOTE_URL],
      refs,
      repo.dir,
    );
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    expect(readLog(shims.bunLog)).toBe(FULL_GATE_LOG);
  });

  test('a new remote branch compares against origin/main, and runs the suites when there is none', () => {
    const repo = makeRepo();
    // No origin/main yet: the range is unknown, so the suites run.
    const unknown = makeShims({ gitLfsInstalled: true });
    let r = runHook(
      'pre-push',
      unknown,
      ['origin', REMOTE_URL],
      pushLine(repo.docsOnly, ZERO_SHA),
      repo.dir,
    );
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    expect(readLog(unknown.bunLog)).toBe(FULL_GATE_LOG);

    // With origin/main at the base, the docs-only branch is recognised.
    git(repo.dir, 'update-ref', 'refs/remotes/origin/main', repo.base);
    const known = makeShims({ gitLfsInstalled: true });
    r = runHook(
      'pre-push',
      known,
      ['origin', REMOTE_URL],
      pushLine(repo.docsOnly, ZERO_SHA),
      repo.dir,
    );
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    expect(readLog(known.bunLog)).toBe(`${SCAN}\n`);
    expect(readLog(known.lfsArgsLog)).toBe(
      `lfs pre-push origin ${REMOTE_URL}\n`,
    );
  });
});

describe('post-checkout, post-commit, post-merge', () => {
  const cases: Array<{ hook: string; args: string[] }> = [
    { hook: 'post-checkout', args: ['e'.repeat(40), 'f'.repeat(40), '1'] },
    { hook: 'post-commit', args: [] },
    { hook: 'post-merge', args: ['0'] },
  ];

  for (const { hook, args } of cases) {
    test(`${hook} calls git lfs ${hook} with the hook's own arguments`, () => {
      const shims = makeShims({ gitLfsInstalled: true });
      const r = runHook(hook, shims, args);
      expect({ code: r.code, stderr: r.stderr }).toEqual({
        code: 0,
        stderr: '',
      });
      expect(readLog(shims.lfsArgsLog)).toBe(
        `${['lfs', hook, ...args].join(' ')}\n`,
      );
      expect(readLog(shims.bunLog)).toBeNull();
    });

    test(`${hook} without git-lfs on PATH exits 2 with OUR message`, () => {
      const shims = makeShims({ gitLfsInstalled: false });
      const r = runHook(hook, shims, args);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(`${hook}: git-lfs is not installed`);
      expect(r.stderr).toContain('Do NOT delete or bypass this hook');
      expect(readLog(shims.lfsArgsLog)).toBeNull();
    });
  }
});
