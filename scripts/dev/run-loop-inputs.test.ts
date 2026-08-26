/**
 * run-loop-inputs.test.ts - proves the run-loop workflow NEVER silently runs an
 * unintended plan.
 *
 * Background: the dev-loop workflow (.claude/workflows/run-loop.js) once carried a
 * hardcoded fallback - `const PLAN = A.plan || 'docs/plans/<some real plan>.md'`.
 * When a launcher passed `args` as a JSON *string* (so `A.plan` was undefined), the
 * fallback fired and the loop ran a real, unrelated, already-finished plan: it did
 * work nobody asked for. This locks the fix: no default plan (missing/blank -> THROW),
 * and stringified args are parsed so a real launch is honoured.
 *
 * The test evaluates the ACTUAL inputs block from the shipped workflow (extracted
 * between its two section-header comments), so it fails loudly if the guard is ever
 * weakened or removed - not a reimplementation that could drift from the real code.
 *
 * Runner: bun test scripts/dev/run-loop-inputs.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const WORKFLOW = join(
  import.meta.dir,
  '..',
  '..',
  '.claude',
  'workflows',
  'run-loop.js',
);

/** Pull the real inputs block out of the workflow, between its section headers. */
function inputsBlock(): string {
  const src = readFileSync(WORKFLOW, 'utf8');
  const start = src.indexOf('// ---- inputs (args)');
  const end = src.indexOf('// ---- the structured result');
  if (start < 0 || end < 0 || end <= start) {
    throw new Error(
      'run-loop-inputs.test.ts is stale: could not locate the inputs block in run-loop.js. ' +
        'If the section headers moved, update the anchors here.',
    );
  }
  return src.slice(start, end);
}

/** Run the real inputs block with a given `args`; return the resolved config or the throw. */
function resolve(args: unknown):
  | {
      ok: true;
      PLAN: string;
      STATE: string;
      SCOPE: string;
      MODE: string;
      KIND: string;
    }
  | { ok: false; error: string } {
  const block = inputsBlock();
  const fn = new Function(
    'args',
    `${block}\n; return { PLAN, STATE, SCOPE, MODE, COMMIT, KIND };`,
  );
  try {
    return {
      ok: true,
      ...(fn(args) as {
        PLAN: string;
        STATE: string;
        SCOPE: string;
        MODE: string;
        KIND: string;
      }),
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

describe('run-loop never runs an unintended plan: no default, refuse instead', () => {
  test('undefined args (launch did not thread) -> THROWS, never a default plan', () => {
    const r = resolve(undefined);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/no plan provided/);
  });

  test('empty object -> THROWS', () => {
    const r = resolve({});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/no plan provided/);
  });

  test('blank/whitespace plan -> THROWS', () => {
    const r = resolve({ plan: '   ' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/no plan provided/);
  });

  test('stringified args WITHOUT a plan -> THROWS (does not fall through to a default)', () => {
    const r = resolve('{"mode":"live","commit":true}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/no plan provided/);
  });
});

describe('run-loop honours a real launch', () => {
  test('stringified args WITH a plan -> parsed; plan honoured, state derived from it', () => {
    const r = resolve('{"plan":"docs/plans/foo-slice-plan.md"}');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.PLAN).toBe('docs/plans/foo-slice-plan.md');
      // STATE must be tied to THIS plan, never another run's.
      expect(r.STATE).toBe('docs/plans/loop-runs/foo-slice-plan-state.md');
    }
  });

  test('proper object with plan + state + scope -> used verbatim', () => {
    const r = resolve({
      plan: 'docs/plans/bar.md',
      state: 'docs/plans/loop-runs/bar-state.md',
      scope: 'slice 2 only',
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.PLAN).toBe('docs/plans/bar.md');
      expect(r.STATE).toBe('docs/plans/loop-runs/bar-state.md');
      expect(r.SCOPE).toBe('slice 2 only');
    }
  });

  test('no hardcoded real plan path remains as a fallback default', () => {
    const block = inputsBlock();
    // The original bug: `A.plan || 'docs/plans/....md'`. Assert no string-literal plan
    // path is OR-ed in as a default anywhere in the inputs resolution.
    expect(block).not.toMatch(/A\.plan\s*\|\|\s*['"]/);
    expect(block).not.toMatch(/\|\|\s*['"]docs\/plans\//);
  });

  test("mode: 'task' is live work with KIND task, not a dry-run", () => {
    const r = resolve({
      plan: 'docs/plans/tasks/foo.md',
      mode: 'task',
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.KIND).toBe('task');
      expect(r.MODE).toBe('live');
    }
  });

  test("mode: 'fix' is live work with KIND fix", () => {
    const r = resolve({
      plan: 'docs/plans/tasks/bar.md',
      mode: 'fix',
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.KIND).toBe('fix');
      expect(r.MODE).toBe('live');
    }
  });
});
