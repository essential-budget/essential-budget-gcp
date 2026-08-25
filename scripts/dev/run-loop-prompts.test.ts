/**
 * run-loop-prompts.test.ts - the maker and fixer prompts are data the loop
 * obeys, so the fast/--full-once rule has to be in them, not just in a guide.
 *
 * Runner: bun test scripts/dev/run-loop-prompts.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const WORKFLOW = readFileSync(
  join(import.meta.dir, '..', '..', '.claude', 'workflows', 'run-loop.js'),
  'utf8',
);

function fnBody(name: string): string {
  const start = WORKFLOW.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`no ${name} in run-loop.js`);
  const next = WORKFLOW.indexOf('\nfunction ', start + 1);
  return WORKFLOW.slice(start, next === -1 ? undefined : next);
}

describe('maker and fixer run the fast gate while iterating and --full once', () => {
  test('makerPrompt states the fast-then-once-full rule', () => {
    const body = fnBody('makerPrompt');
    expect(body).toMatch(/FAST gate/);
    expect(body).toMatch(/--full ONCE/);
    expect(body).not.toMatch(
      /VERIFY: run scripts\/dev\/loop-gate\.sh \(add --full/,
    );
  });

  test('fixerPrompt states the fast-then-once-full rule', () => {
    const body = fnBody('fixerPrompt');
    expect(body).toMatch(/FAST gate/);
    expect(body).toMatch(/--full/);
    expect(body).toMatch(/ONCE only if/);
  });

  test('makerPrompt marks the slice done in the plan graph', () => {
    expect(fnBody('makerPrompt')).toMatch(/"done": true/);
  });
});

describe('the checker records the outcome and re-checks with the complementary lens', () => {
  test('checkerPrompt tells the checker to write Metrics, not the maker', () => {
    const body = fnBody('checkerPrompt');
    expect(body).toMatch(/Reviewer rejections/);
    expect(body).toMatch(/never leave NONE/);
    expect(fnBody('makerPrompt')).not.toMatch(/Reviewer rejections/);
  });

  test('checkerPrompt re-check requires the complementary lens and forbids re-running the gate', () => {
    const body = fnBody('checkerPrompt');
    expect(body).toMatch(/complementary lens/);
    expect(body).toMatch(/do NOT re-run the gate/);
    expect(body).toMatch(/empirical/);
  });
});
