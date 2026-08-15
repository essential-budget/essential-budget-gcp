// gate-lock.test.mjs - PORT of ../parallel-slices/tests/gate-lock.test.mjs,
// pointed at this repository's copy. Keep both in step.
//
// gate-lock.test.mjs - the lock must be shown to EXCLUDE, and the test must be
// shown to detect overlap at all. A lock nobody falsified is a lock that may
// have quietly stopped working.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  existsSync,
  mkdirSync,
} from 'node:fs';
import { tmpdir, hostname } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCK = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '.claude',
  'skills',
  'build-parallel',
  'files',
  'gate-lock.mjs',
);
const dir = mkdtempSync(join(tmpdir(), 'gate-lock-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

// A command that records when it starts and stops, so overlap is detectable.
const marker = join(dir, 'mark.mjs');
writeFileSync(
  marker,
  `
import { appendFileSync } from "node:fs";
const [log, hold] = process.argv.slice(2);
appendFileSync(log, "IN\\n");
await new Promise(r => setTimeout(r, Number(hold)));
appendFileSync(log, "OUT\\n");
`,
);

const maxDepth = (log) => {
  let depth = 0,
    max = 0;
  for (const line of readFileSync(log, 'utf8').split('\n').filter(Boolean)) {
    depth += line === 'IN' ? 1 : -1;
    if (depth > max) max = depth;
  }
  return max;
};
const runLocked = (lockDir, log, hold, extra = []) =>
  new Promise((resolve) => {
    execFile(
      'node',
      [
        LOCK,
        '--lock',
        lockDir,
        '--poll-ms',
        '150',
        ...extra,
        '--',
        'node',
        marker,
        log,
        String(hold),
      ],
      (err) => resolve(err ? (err.code ?? 1) : 0),
    );
  });

test('concurrent runs never overlap', async () => {
  const lockDir = join(dir, 'a.lock'),
    log = join(dir, 'a.log');
  writeFileSync(log, '');
  await Promise.all([
    runLocked(lockDir, log, 400),
    runLocked(lockDir, log, 400),
    runLocked(lockDir, log, 400),
  ]);
  assert.equal(
    readFileSync(log, 'utf8').match(/IN/g).length,
    3,
    'all three ran',
  );
  assert.equal(maxDepth(log), 1, 'never more than one at a time');
});

test('the overlap detector works, so the test above means something', async () => {
  const log = join(dir, 'b.log');
  writeFileSync(log, '');
  await Promise.all(
    [0, 1, 2].map(
      () =>
        new Promise((resolve) => {
          execFile('node', [marker, log, '400'], () => resolve());
        }),
    ),
  );
  assert.ok(
    maxDepth(log) > 1,
    'unlocked runs must overlap or the first test proves nothing',
  );
});

test("the command's exit code passes through", async () => {
  const lockDir = join(dir, 'c.lock');
  const code = await new Promise((resolve) => {
    execFile(
      'node',
      [LOCK, '--lock', lockDir, '--', 'node', '-e', 'process.exit(42)'],
      (err) => resolve(err ? err.code : 0),
    );
  });
  assert.equal(code, 42);
  assert.ok(!existsSync(lockDir), 'lock released after a failing command');
});

test("a dead holder's lock is reclaimed, not jammed forever", async () => {
  const lockDir = join(dir, 'd.lock');
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, 'pid'), '999999'); // a pid that cannot be running
  writeFileSync(join(lockDir, 'label'), 'a process that died');
  const code = await new Promise((resolve) => {
    execFile(
      'node',
      [LOCK, '--lock', lockDir, '--poll-ms', '100', '--', 'node', '-e', '0'],
      (err) => resolve(err ? err.code : 0),
    );
  });
  assert.equal(code, 0, 'a killed holder must not deadlock every future run');
});

test("a live holder's lock is never stolen", async () => {
  const lockDir = join(dir, 'e.lock'),
    log = join(dir, 'e.log');
  writeFileSync(log, '');
  const slow = runLocked(lockDir, log, 1500);
  await new Promise((r) => setTimeout(r, 400));
  const started = Date.now();
  await runLocked(lockDir, log, 10);
  assert.ok(
    Date.now() - started > 500,
    'the second run must have waited, not stolen the lock',
  );
  await slow;
  assert.equal(maxDepth(log), 1);
});

test('a missing command fails loudly instead of hanging', async () => {
  const lockDir = join(dir, 'f.lock');
  const code = await new Promise((resolve) => {
    execFile(
      'node',
      [LOCK, '--lock', lockDir, '--', 'definitely-not-a-real-binary-xyz'],
      (err) => resolve(err ? err.code : 0),
    );
  });
  assert.equal(code, 127);
  assert.ok(
    !existsSync(lockDir),
    'lock released even when the command cannot start',
  );
});

test('two worktrees of one repository share the lock by default', () => {
  // The regression this exists for: the default lock used to be cwd/.gate.lock,
  // and every worker runs in its OWN worktree, so each got a private lock and
  // the guarantee was silently void. Two workers using the documented command,
  // with no --lock, ran straight through each other.
  const repo = mkdtempSync(join(tmpdir(), 'gate-lock-worktrees-'));
  const git = (args, cwd) =>
    execFileSync('git', args, { cwd, encoding: 'utf8' });
  const main = join(repo, 'main');
  mkdirSync(main, { recursive: true });
  git(['init', '-q'], main);
  git(['config', 'user.email', 't@t.t'], main);
  git(['config', 'user.name', 't'], main);
  writeFileSync(join(main, 'a.txt'), 'x\n');
  git(['add', '-A'], main);
  git(['commit', '-qm', 'base'], main);
  const wt1 = join(repo, 'wt1');
  const wt2 = join(repo, 'wt2');
  git(['worktree', 'add', '-q', wt1, 'HEAD'], main);
  git(['worktree', 'add', '-q', wt2, 'HEAD'], main);

  const log = join(repo, 'log');
  writeFileSync(log, '');
  const inWorktree = (cwd) =>
    new Promise((resolve) => {
      // NOTE: no --lock. This is the documented invocation.
      execFile(
        'node',
        [LOCK, '--poll-ms', '150', '--', 'node', marker, log, '500'],
        { cwd },
        () => resolve(),
      );
    });

  return Promise.all([inWorktree(wt1), inWorktree(wt2)]).then(() => {
    assert.equal(readFileSync(log, 'utf8').match(/IN/g).length, 2, 'both ran');
    assert.equal(
      maxDepth(log),
      1,
      'two worktrees overlapped: the default lock is not shared',
    );
    rmSync(repo, { recursive: true, force: true });
  });
});

test('a lock recorded on another machine is stale, not waited on', () => {
  // A .git directory can be copied or cached between machines. The recorded pid
  // may coincidentally be live here and belong to something unrelated, and then
  // every gate waits forever for a process that was never ours.
  const lockDir = join(dir, 'host.lock');
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, 'pid'), String(process.pid)); // alive, and NOT ours
  writeFileSync(join(lockDir, 'label'), 'a run on another machine');
  writeFileSync(join(lockDir, 'host'), 'some-other-machine');
  writeFileSync(join(lockDir, 'boot'), String(Math.floor(Date.now() / 1000)));
  return new Promise((resolve) => {
    execFile(
      'node',
      [LOCK, '--lock', lockDir, '--poll-ms', '100', '--', 'node', '-e', '0'],
      (err) => {
        assert.equal(
          err,
          null,
          "a foreign host's lock must be reclaimed, not waited on",
        );
        resolve();
      },
    );
  });
});

test('a lock recorded before this boot is stale', () => {
  // Same machine, but rebooted: the pid may have been handed to something else.
  const lockDir = join(dir, 'boot.lock');
  mkdirSync(lockDir, { recursive: true });
  writeFileSync(join(lockDir, 'pid'), String(process.pid));
  writeFileSync(join(lockDir, 'label'), 'a run from before the reboot');
  writeFileSync(join(lockDir, 'host'), hostname());
  writeFileSync(
    join(lockDir, 'boot'),
    String(Math.floor(Date.now() / 1000) - 999999),
  );
  return new Promise((resolve) => {
    execFile(
      'node',
      [LOCK, '--lock', lockDir, '--poll-ms', '100', '--', 'node', '-e', '0'],
      (err) => {
        assert.equal(err, null, 'a pre-reboot lock must be reclaimed');
        resolve();
      },
    );
  });
});

test('a live holder on THIS host and boot is still not stolen', () => {
  // The guard must not become a way to steal a legitimate lock.
  const lockDir = join(dir, 'live.lock');
  const log = join(dir, 'live.log');
  writeFileSync(log, '');
  const slow = runLocked(lockDir, log, 1500);
  return new Promise((r) => setTimeout(r, 400))
    .then(() => {
      const started = Date.now();
      return runLocked(lockDir, log, 10).then(() => {
        assert.ok(Date.now() - started > 500, 'a live local holder was robbed');
      });
    })
    .then(() => slow)
    .then(() => assert.equal(maxDepth(log), 1));
});
