/**
 * lfs-tracking.test.ts - proves the help-doc screenshots are Git LFS objects,
 * and only they are.
 *
 * Two silent failures live here. A `.gitattributes` pattern that misses a
 * filename variant (say `-desktop-dark.png`) lets that PNG back into the pack
 * as a plain blob, which is exactly the growth LFS was adopted to stop. And a
 * PNG that reaches this folder from a branch cut before the conversion (or
 * an apply step run in a clone whose filters are off) is committed as a blob
 * under an LFS pattern: nothing complains, the file works, and the repository
 * keeps growing. This test asserts, for EVERY PNG in the index, that the
 * staged blob is a pointer; the fix it names is `git add --renormalize`.
 *
 * It reads no image bytes. In CI `actions/checkout` leaves the working tree
 * holding pointers (no LFS smudge), and before the conversion commit exists
 * HEAD still holds blobs, so the working tree and HEAD are both the wrong
 * oracle; the INDEX is what a commit would record, and `git check-attr` is
 * what the filter consults. `git lfs ls-files` cross-checks the two against
 * git-lfs's own reading of the repository.
 *
 * The next block replays "what an apply looks like in a diff" from the
 * runbook in a throwaway repository: the conversion commit diffs as `Bin`,
 * and from then on an apply over a committed pointer is a two-line TEXT
 * change that `git lfs status` names `(LFS: <old> -> LFS: <new>)`. The
 * runbook quotes that output, and this is what keeps the quote honest (the
 * first draft described the pre-conversion shape as the steady state).
 *
 * The last block replays the runbook's `git push --no-verify` recovery
 * against a bare file:// remote: the bypass skips the hook's LFS upload and
 * moves origin/<branch>, so the plain `git lfs push origin <branch>` (which
 * offers only objects that ref does not reach) uploads nothing, and the
 * `--all` form is the one that fills the remote store. The hook header and
 * the runbook must name the `--all` form; the first draft named the plain
 * one and the independent check caught it.
 *
 * Runner: bun test (root `test:harness`, which the loop gate's G2 leg runs).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO_ROOT = join(import.meta.dir, '../..');
const FOLDER = 'docs/user-documentation/screenshots';
const LFS_LINE = `${FOLDER}/**/*.png filter=lfs diff=lfs merge=lfs -text`;
/** Ground truth: the first line of every pointer (git-lfs spec). */
const POINTER_FIRST_LINE = 'version https://git-lfs.github.com/spec/v1\n';
const POINTER_MAX_BYTES = 1024;
const RENORMALIZE = `git add --renormalize ${FOLDER}`;

function git(
  args: string[],
  stdin?: string,
): { code: number; out: Buffer; err: string } {
  const r = Bun.spawnSync(['git', ...args], {
    cwd: REPO_ROOT,
    stdin: stdin === undefined ? undefined : Buffer.from(stdin),
  });
  return {
    code: r.exitCode ?? -1,
    out: Buffer.from(r.stdout),
    err: r.stderr.toString(),
  };
}

function gitLines(args: string[], stdin?: string): string[] {
  const r = git(args, stdin);
  if (r.code !== 0)
    throw new Error(`git ${args.join(' ')} failed (${r.code}): ${r.err}`);
  return r.out
    .toString('utf8')
    .split('\n')
    .filter((l) => l.length > 0);
}

/** PNGs under the folder, as the INDEX lists them. */
const indexPngs = (): string[] =>
  gitLines(['ls-files', '--', `${FOLDER}/*.png`]);

/** `git check-attr filter` for each path, as `{ path -> value }`. */
function filterAttr(paths: string[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of gitLines(['check-attr', 'filter', '--', ...paths])) {
    // "<path>: filter: <value>"
    const m = line.match(/^(.+): filter: (.+)$/);
    if (m) map.set(m[1], m[2]);
  }
  return map;
}

interface StagedBlob {
  path: string;
  size: number;
  content: Buffer;
}

/**
 * The staged blob for every path, through ONE `git cat-file --batch` over
 * `:<path>` names (one git process, not one per PNG). Output per object:
 * "<sha> blob <size>\n" + <size> bytes + "\n".
 */
function stagedBlobs(paths: string[]): StagedBlob[] {
  const r = git(['cat-file', '--batch'], paths.map((p) => `:${p}\n`).join(''));
  if (r.code !== 0) throw new Error(`git cat-file --batch failed: ${r.err}`);
  const out = r.out;
  const blobs: StagedBlob[] = [];
  let offset = 0;
  for (const path of paths) {
    const headerEnd = out.indexOf(0x0a, offset);
    const header = out.subarray(offset, headerEnd).toString('utf8');
    const m = header.match(/^[0-9a-f]{40,64} blob (\d+)$/);
    if (!m)
      throw new Error(`unexpected cat-file header for ${path}: "${header}"`);
    const size = Number(m[1]);
    const start = headerEnd + 1;
    blobs.push({ path, size, content: out.subarray(start, start + size) });
    offset = start + size + 1; // trailing newline after the content
  }
  return blobs;
}

const isPointer = (b: StagedBlob): boolean =>
  b.size < POINTER_MAX_BYTES &&
  b.content.subarray(0, POINTER_FIRST_LINE.length).toString('latin1') ===
    POINTER_FIRST_LINE;

const pointerOid = (b: StagedBlob): string | undefined =>
  b.content.toString('utf8').match(/^oid sha256:([0-9a-f]{64})$/m)?.[1];

describe('.gitattributes (representation decision 1)', () => {
  test('carries exactly one LFS line, for the screenshot PNGs', () => {
    const lfsLines = readFileSync(join(REPO_ROOT, '.gitattributes'), 'utf8')
      .split('\n')
      .filter((l) => l.includes('filter=lfs'));
    expect(lfsLines).toEqual([LFS_LINE]);
  });
});

describe('filter attribute (R2)', () => {
  test('the three filename shapes are lfs; the markdown in the folder is not', () => {
    const pngs = indexPngs();
    const pick = (label: string, matches: (p: string) => boolean): string => {
      const found = pngs.find(matches);
      if (!found) throw new Error(`no ${label} PNG in the index`);
      return found;
    };
    const variant = /-(desktop|dark|desktop-dark)\.png$/;
    const samples = {
      plain: pick('plain', (p) => !variant.test(p)),
      desktop: pick('-desktop', (p) => /-desktop\.png$/.test(p)),
      desktopDark: pick('-desktop-dark', (p) => /-desktop-dark\.png$/.test(p)),
    };
    const markdown = [`${FOLDER}/README.md`, `${FOLDER}/CAPTURE-AUDIT.md`];
    const attrs = filterAttr([...Object.values(samples), ...markdown]);
    for (const path of Object.values(samples)) {
      expect({ path, filter: attrs.get(path) }).toEqual({
        path,
        filter: 'lfs',
      });
    }
    for (const path of markdown) {
      expect({ path, filter: attrs.get(path) }).toEqual({
        path,
        filter: 'unspecified',
      });
    }
  });

  test('a PNG outside the folder is NOT under the pattern', () => {
    const others = gitLines(['ls-files', '--', '*.png', `:!${FOLDER}`]);
    expect(others.length).toBeGreaterThan(0);
    const attrs = filterAttr(others.slice(0, 3));
    for (const path of others.slice(0, 3)) {
      expect({ path, filter: attrs.get(path) }).toEqual({
        path,
        filter: 'unspecified',
      });
    }
  });
});

describe('the staged screenshots (R1, and the merge guard)', () => {
  const pngs = indexPngs();
  const blobs = stagedBlobs(pngs);

  test('the folder still holds the screenshot set', () => {
    // A pattern or a move that emptied the folder would make the assertions
    // below pass vacuously.
    expect(pngs.length).toBeGreaterThan(100);
    expect(blobs.length).toBe(pngs.length);
  });

  test('EVERY PNG in the index is an LFS pointer, not a git blob', () => {
    const blobsNotPointers = blobs
      .filter((b) => !isPointer(b))
      .map((b) => b.path);
    expect({ blobsNotPointers, fix: RENORMALIZE }).toEqual({
      blobsNotPointers: [],
      fix: RENORMALIZE,
    });
  });

  test('git lfs ls-files agrees: the same objects, only paths in the folder', () => {
    const r = git(['lfs', 'ls-files', '--long']);
    if (r.code !== 0) {
      throw new Error(
        `git lfs ls-files failed (${r.code}): ${r.err}\n` +
          'git-lfs must be installed once per machine (brew install git-lfs); see ' +
          'docs/core-platform/development/screenshot-automation.md, section "Git LFS".',
      );
    }
    const listed = r.out
      .toString('utf8')
      .split('\n')
      .filter((l) => l.length > 0)
      .map((line) => {
        // "<oid64> <* or -> <path>"
        const m = line.match(/^([0-9a-f]{64}) [*-] (.+)$/);
        if (!m) throw new Error(`unexpected git lfs ls-files line: "${line}"`);
        return { oid: m[1], path: m[2] };
      });
    // Every path git-lfs tracks is a screenshot PNG: nothing else is under an
    // LFS pattern (R2, "no other path is tracked").
    const indexSet = new Set(pngs);
    const strays = listed.map((l) => l.path).filter((p) => !indexSet.has(p));
    expect(strays).toEqual([]);
    // And git-lfs knows every object the index points at. Compared as OID
    // sets, not as a line count: byte-identical screenshots share one object
    // (several pages reuse a capture), and git-lfs 3.7 lists some of those
    // duplicates once, so the path count is not a stable oracle; the object
    // set is.
    const indexOids = new Set(
      blobs.map(pointerOid).filter((o): o is string => Boolean(o)),
    );
    expect(indexOids.size).toBeGreaterThan(0);
    const listedOids = new Set(listed.map((l) => l.oid));
    expect([...indexOids].filter((o) => !listedOids.has(o))).toEqual([]);
    // git-lfs 3.7 has one more duplicate-object artifact: while an update to
    // several byte-identical paths is staged but not yet committed, ls-files
    // can emit a path's HEAD entry instead of its staged one (seen for the
    // subscription-billing-page aliases of the account-billing captures in
    // the 2026-08-23 regeneration; the index, the working tree, `git lfs
    // status` and the object store all agreed on the new object). Tolerate
    // exactly that: a listed OID the index does not know must be the listed
    // path's own HEAD pointer; anything else still fails.
    const isStaleHeadListing = (l: { oid: string; path: string }): boolean => {
      const r = git(['cat-file', '-p', `HEAD:${l.path}`]);
      if (r.code !== 0) return false;
      return (
        r.out.toString('utf8').match(/^oid sha256:([0-9a-f]{64})$/m)?.[1] ===
        l.oid
      );
    };
    expect(
      listed.filter((l) => !indexOids.has(l.oid) && !isStaleHeadListing(l)),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Throwaway repositories for the two replay blocks below.
// ---------------------------------------------------------------------------

const INSTALL_HINT =
  'git-lfs must be installed once per machine (brew install git-lfs); see ' +
  'docs/core-platform/development/screenshot-automation.md, section "Git LFS".';

/** The path an apply writes, inside the throwaway repositories. */
const SAMPLE_PNG = `${FOLDER}/sample.png`;
// A real 1x1 PNG (NUL bytes included, so git's binary detection sees an
// image). git-lfs hashes bytes and never parses the image, so the second
// capture is the same PNG with a trailer: different bytes, different OID.
const PNG_A = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
    '1f15c4890000000a49444154789c63000100000500010d0a2db4000000' +
    '0049454e44ae426082',
  'hex',
);
const PNG_B = Buffer.concat([PNG_A, Buffer.from('second capture\n')]);
const sha256 = (b: Buffer): string =>
  createHash('sha256').update(b).digest('hex');
const OID_A = sha256(PNG_A);
const OID_B = sha256(PNG_B);

const lines = (out: string): string[] =>
  out.split('\n').filter((l) => l.length > 0);

interface ScratchRepo {
  /** The temp directory; the repository is `<root>/work`, so a bare remote can sit beside it. */
  root: string;
  /** The working tree. */
  dir: string;
  /** git in the working tree, under the isolated config; throws on a non-zero exit. */
  run: (args: string[]) => string;
  /** Same, but returns the exit code and both streams for commands whose silence or exit code is the assertion. */
  tryRun: (args: string[]) => { code: number; out: string; err: string };
}

/**
 * A throwaway repository (branch `main`) with this repository's LFS line
 * and the four `filter.lfs.*` settings `git lfs install` writes, configured
 * LOCALLY under an empty global config, so the machine's own git config
 * plays no part. No core.hooksPath: whenever its filter runs, git-lfs
 * writes its four hooks into a hooks directory that has none, and under
 * the default `.git/hooks` that is harmless and invisible to `git status`
 * (a path inside the worktree would show up as untracked).
 *
 * `withLfsLine` writes `.gitattributes` before anything is added, so the
 * first commit already holds pointers; the R3 block leaves it out to commit
 * a plain blob first and replay the conversion.
 */
function makeScratchRepo(
  prefix: string,
  opts: { withLfsLine: boolean },
): ScratchRepo {
  if (!Bun.which('git-lfs')) throw new Error(INSTALL_HINT);
  const root = mkdtempSync(join(tmpdir(), prefix));
  const dir = join(root, 'work');
  mkdirSync(dir);
  const tryRun = (args: string[]) => {
    const r = Bun.spawnSync(['git', ...args], {
      cwd: dir,
      env: {
        ...process.env,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
      },
    });
    return {
      code: r.exitCode ?? -1,
      out: r.stdout.toString('utf8'),
      err: r.stderr.toString('utf8'),
    };
  };
  const run = (args: string[]): string => {
    const r = tryRun(args);
    if (r.code !== 0)
      throw new Error(`git ${args.join(' ')} failed (${r.code}): ${r.err}`);
    return r.out;
  };
  run(['init', '-q', '-b', 'main']);
  for (const [key, value] of [
    ['user.name', 'lfs-tracking.test'],
    ['user.email', 'lfs-tracking.test@example.invalid'],
    ['commit.gpgsign', 'false'],
    // Exactly what `git lfs install` writes, and nothing under diff.lfs.*
    ['filter.lfs.clean', 'git-lfs clean -- %f'],
    ['filter.lfs.smudge', 'git-lfs smudge -- %f'],
    ['filter.lfs.process', 'git-lfs filter-process'],
    ['filter.lfs.required', 'true'],
  ])
    run(['config', '--local', key, value]);
  if (opts.withLfsLine)
    writeFileSync(join(dir, '.gitattributes'), `${LFS_LINE}\n`);
  mkdirSync(join(dir, FOLDER), { recursive: true });
  return { root, dir, run, tryRun };
}

describe('what an apply looks like in a diff (R3, steady state)', () => {
  // One PNG is committed as a plain blob, converted the way A.1 converted
  // the folder (`.gitattributes` by hand + `git add --renormalize`), and
  // then a different PNG is written over the same path the way
  // `docs:screenshots:apply` writes it.
  const PNG_PATH = SAMPLE_PNG;
  let scratch: ScratchRepo;
  let repo: string;
  const run = (args: string[]): string => scratch.run(args);

  beforeAll(() => {
    scratch = makeScratchRepo('lfs-apply-', { withLfsLine: false });
    repo = scratch.dir;
    writeFileSync(join(repo, PNG_PATH), PNG_A);
    run(['add', PNG_PATH]);
    run(['commit', '-q', '-m', 'a screenshot committed as a plain blob']);
  });
  afterAll(() => {
    if (scratch) rmSync(scratch.root, { recursive: true, force: true });
  });

  test('the conversion commit (blob -> pointer) is the one diff that shows Bin', () => {
    writeFileSync(join(repo, '.gitattributes'), `${LFS_LINE}\n`);
    run(['add', '.gitattributes']);
    run(['add', '--renormalize', FOLDER]);
    const stat = run(['diff', '--cached', '--stat', '--', PNG_PATH]);
    expect(stat).toMatch(
      new RegExp(`${PNG_PATH} \\| Bin ${PNG_A.length} -> \\d+ bytes`),
    );
    run(['commit', '-q', '-m', 'move the screenshot to Git LFS']);
    const head = run(['cat-file', '-p', `HEAD:${PNG_PATH}`]);
    expect(head.startsWith(POINTER_FIRST_LINE)).toBe(true);
    expect(head).toContain(`oid sha256:${OID_A}\n`);
  });

  test('an apply over a committed pointer is a two-line text diff, and git lfs status names both OIDs', () => {
    writeFileSync(join(repo, PNG_PATH), PNG_B);
    // Before staging: the working tree holds the real image, the index the
    // old pointer; git cleans the working-tree side for the comparison.
    expect(lines(run(['diff', '--numstat', '--', PNG_PATH]))).toEqual([
      `2\t2\t${PNG_PATH}`,
    ]);
    expect(run(['lfs', 'status'])).toContain(
      `${PNG_PATH} (LFS: ${OID_A.slice(0, 7)} -> File: ${OID_B.slice(0, 7)})`,
    );

    run(['add', PNG_PATH]);
    const stat = run(['diff', '--cached', '--stat', '--', PNG_PATH]);
    expect(stat).toContain(`${PNG_PATH} | 4 ++--`);
    expect(stat).toContain('1 file changed, 2 insertions(+), 2 deletions(-)');
    expect(stat).not.toContain('Bin');
    const diff = lines(run(['diff', '--cached', '--', PNG_PATH]));
    expect(diff).toContain(` ${POINTER_FIRST_LINE.trimEnd()}`); // unchanged
    expect(diff).toContain(`-oid sha256:${OID_A}`);
    expect(diff).toContain(`-size ${PNG_A.length}`);
    expect(diff).toContain(`+oid sha256:${OID_B}`);
    expect(diff).toContain(`+size ${PNG_B.length}`);
    expect(run(['lfs', 'status'])).toContain(
      `${PNG_PATH} (LFS: ${OID_A.slice(0, 7)} -> LFS: ${OID_B.slice(0, 7)})`,
    );

    // Undo: the index returns to HEAD's pointer and the smudge filter writes
    // the previous image back from the local LFS store.
    run(['restore', '--staged', '--worktree', '--', PNG_PATH]);
    expect(run(['status', '--porcelain'])).toBe('');
    expect(readFileSync(join(repo, PNG_PATH)).equals(PNG_A)).toBe(true);

    // Committed, the shape is the same and the new object is what a push
    // would upload.
    writeFileSync(join(repo, PNG_PATH), PNG_B);
    run(['add', PNG_PATH]);
    run(['commit', '-q', '-m', 'apply one screenshot']);
    expect(lines(run(['show', '--numstat', '--format=', 'HEAD']))).toEqual([
      `2\t2\t${PNG_PATH}`,
    ]);
    expect(run(['lfs', 'ls-files', '--long'])).toContain(
      `${OID_B} * ${PNG_PATH}`,
    );
  });
});

describe('recovery after git push --no-verify (the runbook command)', () => {
  // The bypass skips .githooks/pre-push, and with it the LFS upload, so the
  // pointers land on the remote with nothing behind them. Replayed against
  // a bare file:// remote (git-lfs stores objects under <remote>/lfs/objects
  // for a file:// URL): the bypassed push moves origin/main, the plain `git
  // lfs push origin main` offers only what origin/main does not reach and so
  // uploads nothing, and `--all` is the form that fills the store. The hook
  // header and the runbook must name that form.
  let scratch: ScratchRepo;
  let remoteStore: string;
  const objectPath = (oid: string): string =>
    join(remoteStore, oid.slice(0, 2), oid.slice(2, 4), oid);

  beforeAll(() => {
    scratch = makeScratchRepo('lfs-recovery-', { withLfsLine: true });
    const remote = join(scratch.root, 'remote.git');
    remoteStore = join(remote, 'lfs', 'objects');
    scratch.run(['init', '-q', '--bare', remote]);
    scratch.run(['remote', 'add', 'origin', `file://${remote}`]);
    writeFileSync(join(scratch.dir, SAMPLE_PNG), PNG_A);
    scratch.run(['add', '.gitattributes', SAMPLE_PNG]);
    scratch.run(['commit', '-q', '-m', 'apply one screenshot']);
  });
  afterAll(() => {
    if (scratch) rmSync(scratch.root, { recursive: true, force: true });
  });

  test('the bypassed push moves origin/main and uploads no object', () => {
    // The commit holds a pointer, and that object is what the hook would
    // have uploaded.
    expect(scratch.run(['cat-file', '-p', `HEAD:${SAMPLE_PNG}`])).toContain(
      `oid sha256:${OID_A}\n`,
    );
    scratch.run(['push', '-q', '--no-verify', 'origin', 'main']);
    expect(scratch.run(['rev-parse', 'origin/main'])).toBe(
      scratch.run(['rev-parse', 'HEAD']),
    );
    expect(existsSync(objectPath(OID_A))).toBe(false);
  });

  test('the plain `git lfs push origin <branch>` prints nothing, exits 0 and uploads nothing', () => {
    const r = scratch.tryRun(['lfs', 'push', 'origin', 'main']);
    expect({ code: r.code, out: r.out, err: r.err }).toEqual({
      code: 0,
      out: '',
      err: '',
    });
    expect(existsSync(objectPath(OID_A))).toBe(false);
  });

  test('`git lfs push --all origin <branch>` is the recovery: the object reaches the remote', () => {
    const r = scratch.tryRun(['lfs', 'push', '--all', 'origin', 'main']);
    expect(r.code).toBe(0);
    expect(existsSync(objectPath(OID_A))).toBe(true);
    expect(readFileSync(objectPath(OID_A)).equals(PNG_A)).toBe(true);
  });

  test('the hook header and the runbook name the --all form', () => {
    const RECOVERY = 'git lfs push --all origin <branch>';
    const hook = readFileSync(join(REPO_ROOT, '.githooks/pre-push'), 'utf8');
    expect(hook).toContain(`Recover with: ${RECOVERY}`);
    const runbook = readFileSync(
      join(
        REPO_ROOT,
        'docs/core-platform/development/screenshot-automation.md',
      ),
      'utf8',
    );
    expect(runbook).toContain(`recover with \`${RECOVERY}\``);
  });
});
