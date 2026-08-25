// PORT of ../parallel-slices/tests/plan-check.test.mjs, pointed at the bundle
// this repository installs. Keep both in step.
//
// plan-check.test.mjs - every check must be shown to FAIL on a bad plan.
// A validator nobody falsified is a validator that might approve anything.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const CHECKER = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '.claude',
  'skills',
  'compile-slice-plan',
  'files',
  'plan-check.mjs',
);
const dir = mkdtempSync(join(tmpdir(), 'plan-check-'));
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

import { mkdirSync } from 'node:fs';
const touchFile = (rel) => {
  const full = join(dir, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, 'x');
  return rel;
};
const GOOD = {
  tier: 'parallel',
  slices: [
    {
      id: 'A.1',
      wave: 0,
      gate: 'migration',
      touches: [touchFile('apps/backend/migrations/1.sql')],
      dependsOn: [],
    },
    {
      id: 'B.1',
      wave: 1,
      gate: 'fast',
      touches: [touchFile('apps/mobile/src/decoder.ts')],
      dependsOn: ['A.1'],
    },
    {
      id: 'B.2',
      wave: 1,
      gate: 'fast',
      touches: [touchFile('packages/shared/src/schema.ts')],
      dependsOn: ['A.1'],
    },
  ],
};
const write = (name, graph, extra = '') => {
  const p = join(dir, name);
  writeFileSync(
    p,
    `# Plan\n\n## Dependency research\nfoo 1.0, MIT, checked today.\n\n## Confidence statement\nnothing open.\n${extra}\n\n\`\`\`json plan-graph\n${JSON.stringify(graph, null, 2)}\n\`\`\`\n`,
  );
  return p;
};
const run = (p, args = []) => {
  try {
    return {
      code: 0,
      out: execFileSync('node', [CHECKER, p, '--repo', dir, ...args], {
        encoding: 'utf8',
      }),
    };
  } catch (e) {
    return { code: e.status, out: (e.stdout || '') + (e.stderr || '') };
  }
};

test('a correct plan passes', () => {
  const r = run(write('good.md', GOOD));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /widest 2 concurrent/);
});

test('two slices in one wave touching the same file are refused', () => {
  const bad = structuredClone(GOOD);
  bad.slices[2].touches = ['apps/mobile/src/decoder.ts']; // same file as B.1
  const r = run(write('collide.md', bad));
  assert.equal(r.code, 1);
  assert.match(r.out, /B\.1 and B\.2 both touch/);
});

test("a directory containing another slice's file is refused", () => {
  const bad = structuredClone(GOOD);
  bad.slices[2].touches = [
    touchFile('apps/mobile/src/other.ts'),
    'apps/mobile/src',
  ]; // contains decoder.ts
  const r = run(write('contain.md', bad));
  assert.equal(r.code, 1);
  assert.match(r.out, /cannot run concurrently/);
});

test('a similarly-named sibling path is NOT a false positive', () => {
  const ok = structuredClone(GOOD);
  ok.slices[2].touches = [touchFile('apps/mobile/src-legacy/x.ts')];
  assert.equal(run(write('sibling.md', ok)).code, 0);
});

test('a dependency that does not exist is refused', () => {
  const bad = structuredClone(GOOD);
  bad.slices[1].dependsOn = ['Z.9'];
  const r = run(write('ghost.md', bad));
  assert.equal(r.code, 1);
  assert.match(r.out, /depends on Z\.9, which is not in the plan/);
});

test('a dependency in the same or a later wave is refused (so cycles cannot exist)', () => {
  const bad = structuredClone(GOOD);
  bad.slices[2].dependsOn = ['B.1']; // same wave
  const r = run(write('cycle.md', bad));
  assert.equal(r.code, 1);
  assert.match(r.out, /does not run earlier/);
});

test('two migration slices in one wave are refused', () => {
  const bad = structuredClone(GOOD);
  bad.slices[1].gate = 'migration';
  bad.slices[2].gate = 'migration';
  const r = run(write('migrations.md', bad));
  assert.equal(r.code, 1);
  assert.match(r.out, /Only one can hold the database/);
});

test('a slice with no gate class is refused', () => {
  const bad = structuredClone(GOOD);
  delete bad.slices[1].gate;
  assert.equal(run(write('nogate.md', bad)).code, 1);
});

test('a tier that disagrees with the milestone is refused', () => {
  const ms = join(dir, 'milestone.md');
  writeFileSync(ms, '## Process tier: **parallel**, over a contract\n');
  const bad = structuredClone(GOOD);
  bad.tier = 'solo';
  const r = run(write('tier.md', bad), ['--milestone', ms]);
  assert.equal(r.code, 1);
  assert.match(r.out, /tier mismatch/);
  assert.equal(run(write('tier-ok.md', GOOD), ['--milestone', ms]).code, 0);
});

test('a plan with no dependency research or confidence statement is refused', () => {
  const p = join(dir, 'bare.md');
  writeFileSync(
    p,
    `# Plan\n\n\`\`\`json plan-graph\n${JSON.stringify(GOOD)}\n\`\`\`\n`,
  );
  const r = run(p);
  assert.equal(r.code, 1);
  assert.match(r.out, /Dependency research/);
  assert.match(r.out, /Confidence statement/);
});

test('a plan with no graph at all is refused, not silently passed', () => {
  const p = join(dir, 'nograph.md');
  writeFileSync(p, '# Plan\n\nprose only.\n');
  const r = run(p);
  assert.equal(r.code, 2);
  assert.match(r.out, /no ```json plan-graph block/);
});

test('a touches path that does not exist is refused', () => {
  const bad = structuredClone(GOOD);
  bad.slices[1].touches = ['apps/backend/src/schemas/does-not-exist.ts'];
  const r = run(write('ghostpath.md', bad));
  assert.equal(r.code, 1);
  assert.match(r.out, /does not exist.*list it under "creates"/s);
});

test('a creates path that already exists is refused', () => {
  const existing = touchFile('apps/mobile/src/already-here.ts');
  const bad = structuredClone(GOOD);
  bad.slices[1].creates = [existing];
  const r = run(write('existspath.md', bad));
  assert.equal(r.code, 1);
  assert.match(r.out, /already exists.*list it under "touches"/s);
});

test('a created file collides with another slice touching it in the same wave', () => {
  const bad = structuredClone(GOOD);
  bad.slices[1].creates = ['apps/mobile/src/new-thing.ts'];
  bad.slices[2].creates = ['apps/mobile/src/new-thing.ts'];
  const r = run(write('createcollide.md', bad));
  assert.equal(r.code, 1);
  assert.match(r.out, /cannot run concurrently/);
});

test('a DONE slice is not re-checked against the filesystem it already changed', () => {
  // Everything a built slice created now exists, which is the point. Re-checking
  // it turns success into a failure and teaches people to ignore the checker.
  const existing = touchFile('apps/backend/migrations/137_built.sql');
  const bad = structuredClone(GOOD);
  bad.slices[1].creates = [existing];
  assert.equal(
    run(write('donepath-fails.md', bad)).code,
    1,
    'an unbuilt slice must still be checked',
  );

  const done = structuredClone(GOOD);
  done.slices[1].creates = [existing];
  done.slices[1].done = true;
  assert.equal(
    run(write('donepath-ok.md', done)).code,
    0,
    'a done slice must be exempt',
  );
});

test('creates a path that exists fails, and the same plan with done: true passes', () => {
  const existing = touchFile('apps/mobile/src/built-already.ts');
  const unbuilt = structuredClone(GOOD);
  unbuilt.slices[1].creates = [existing];
  const failed = run(write('creates-exists-unbuilt.md', unbuilt));
  assert.equal(failed.code, 1);
  assert.match(failed.out, /already exists/);

  const built = structuredClone(GOOD);
  built.slices[1].creates = [existing];
  built.slices[1].done = true;
  assert.equal(run(write('creates-exists-done.md', built)).code, 0);
});
