/**
 * githooks-lfs.test.ts - proves the repo-tracked hooks in .githooks/ hand the
 * Git LFS work to git-lfs correctly, under core.hooksPath.
 *
 * The failure this guards against is silent. `git lfs install` cannot write
 * its hooks here (core.hooksPath points at the tracked .githooks/, whose
 * pre-push already carries the SQL security scan), so the LFS calls are
 * merged into those files by hand. If pre-push ever consumes the ref list on
 * stdin before forwarding it (the old `while read` loop did exactly that),
 * `git lfs pre-push` receives an empty list, the push succeeds, and the
 * remote ends up with pointer files that have no objects behind them. No CI
 * job reads the PNG bytes, so nothing else would notice.
 *
 * The hooks run against shims on a PATH that holds ONLY the shim directory:
 * a `bun` that records its arguments, a `git` that records `lfs ...`
 * subcommands (arguments and stdin) and execs the real git for everything
 * else (the hook's first line is `git rev-parse --show-toplevel`), symlinks
 * to the plain utilities the hooks use (`cat`, `dirname`), and, when the
 * case says git-lfs is installed, a `git-lfs` stub for `command -v` to find.
 * Narrowing PATH this far is what lets the "git-lfs absent" case pass on a
 * machine (or a CI runner) that has git-lfs in /usr/bin.
 *
 * Runner: bun test (root `test:harness`, which the loop gate's G2 leg runs).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
const PASSTHROUGH_UTILITIES = ['cat', 'dirname'] as const;
const REAL_UTILITIES = Object.fromEntries(
  PASSTHROUGH_UTILITIES.map((name) => [name, Bun.which(name)]),
) as Record<(typeof PASSTHROUGH_UTILITIES)[number], string | null>;

const ZERO_SHA = '0'.repeat(40);
const REMOTE_URL = 'https://github.com/eb-app/my-eb-app.git';
// Two refs, NO trailing newline: git-lfs tolerates that, and it is the shape
// `"$(cat)"` produces, so the replay must survive it unchanged.
const TWO_REFS =
  `refs/heads/feature/a ${'a'.repeat(40)} refs/heads/feature/a ${'b'.repeat(40)}\n` +
  `refs/heads/feature/b ${'c'.repeat(40)} refs/heads/feature/b ${ZERO_SHA}`;
const ONLY_DELETES = `refs/heads/gone ${ZERO_SHA} refs/heads/gone ${'d'.repeat(40)}\n`;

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
 * - scanExitCode: what `bun run security:scan-sql` exits with.
 */
function makeShims(opts: {
  gitLfsInstalled: boolean;
  scanExitCode?: number;
}): Shims {
  const dir = join(root, `case-${seq++}`);
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  const bunLog = join(dir, 'bun.log');
  const lfsArgsLog = join(dir, 'lfs-args.log');
  const lfsStdinLog = join(dir, 'lfs-stdin.log');

  writeExecutable(
    join(bin, 'bun'),
    `#!${REAL_BASH}\nprintf '%s\\n' "$*" >> '${bunLog}'\nexit ${opts.scanExitCode ?? 0}\n`,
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
  return { bin, bunLog, lfsArgsLog, lfsStdinLog };
}

function runHook(
  hook: string,
  shims: Shims,
  args: string[],
  stdin = '',
): { code: number; stdout: string; stderr: string } {
  const r = Bun.spawnSync([REAL_BASH!, join(HOOKS_DIR, hook), ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, PATH: shims.bin },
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

describe('pre-push', () => {
  test('forwards the SAME ref list to the SQL scan and to git lfs pre-push', () => {
    const shims = makeShims({ gitLfsInstalled: true });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], TWO_REFS);
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    // The scan ran, by the exact script name the hook has always used.
    expect(readLog(shims.bunLog)).toBe('run security:scan-sql\n');
    // git lfs pre-push received the hook's own arguments (remote name, url)...
    expect(readLog(shims.lfsArgsLog)).toBe(
      `lfs pre-push origin ${REMOTE_URL}\n`,
    );
    // ...and the two-line ref list, byte for byte. A hook that consumed stdin
    // in its own loop first would hand git-lfs an empty string here.
    expect(readLog(shims.lfsStdinLog)).toBe(TWO_REFS);
  });

  test('runs the scan BEFORE the upload, so a refused push uploads nothing', () => {
    const shims = makeShims({ gitLfsInstalled: true, scanExitCode: 1 });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], TWO_REFS);
    expect(r.code).not.toBe(0);
    expect(readLog(shims.bunLog)).toBe('run security:scan-sql\n');
    expect(readLog(shims.lfsArgsLog)).toBeNull();
  });

  test('a push that only deletes remote branches exits 0 without calling either', () => {
    const shims = makeShims({ gitLfsInstalled: true });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], ONLY_DELETES);
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    expect(readLog(shims.bunLog)).toBeNull();
    expect(readLog(shims.lfsArgsLog)).toBeNull();
  });

  test('an empty ref list (nothing to push) exits 0 without calling either', () => {
    const shims = makeShims({ gitLfsInstalled: true });
    const r = runHook('pre-push', shims, ['origin', REMOTE_URL], '');
    expect({ code: r.code, stderr: r.stderr }).toEqual({ code: 0, stderr: '' });
    expect(readLog(shims.bunLog)).toBeNull();
    expect(readLog(shims.lfsArgsLog)).toBeNull();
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
