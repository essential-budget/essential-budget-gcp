/**
 * run-loop-completeness.test.ts - proves the run-loop workflow NEVER reports FINISHED
 * on a maker's unverified "nothing left" claim, so planned work cannot be silently skipped.
 *
 * Background: "finished" used to rest on a single maker returning `all_done`. A maker that
 * wrongly read the plan as already built ended the whole run early, skipping planned slices.
 * The fix: before the loop is allowed to FINISH, an INDEPENDENT completeness auditor re-checks
 * the plan's full slice list against the live tree. If it finds owed slices, the loop feeds
 * them back and keeps building; a maker that keeps claiming done against the same owed set is
 * escalated to the human.
 *
 * These tests execute the ACTUAL shipped workflow body (.claude/workflows/run-loop.js) with a
 * scripted `agent`, so they fail loudly if the completeness gate is weakened or removed - not a
 * reimplementation that could drift from the real code.
 *
 * Runner: bun test scripts/dev/run-loop-completeness.test.ts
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

interface AgentCall {
  prompt: string;
  label: string;
}
type AgentStub = (call: AgentCall) => unknown;
interface WorkflowResult {
  terminal: { state: string; reason?: string; slice?: string };
  handled: string[];
}

/** Run the REAL workflow body with a scripted agent; capture every agent call. */
async function runWorkflow(
  args: unknown,
  agentStub: AgentStub,
): Promise<{ result: WorkflowResult; calls: AgentCall[] }> {
  const src = readFileSync(WORKFLOW, 'utf8').replace(
    'export const meta',
    'const meta',
  );
  const calls: AgentCall[] = [];
  // The workflow body ends in a top-level `return {...}` and uses top-level await, so wrap it in
  // an async arrow (the same way the workflow runtime does) to make both legal under new Function.
  const body = `return (async () => {\n${src}\n})();`;
  const fn = new Function(
    'args',
    'budget',
    'agent',
    'log',
    'phase',
    'parallel',
    'pipeline',
    body,
  );
  const budget = { total: null, spent: () => 0, remaining: () => Infinity };
  const agent = async (
    prompt: string,
    opts: { label: string; schema: unknown },
  ) => {
    const call = { prompt, label: opts.label };
    calls.push(call);
    return agentStub(call);
  };
  const noop = () => {};
  const result = (await fn(
    args,
    budget,
    agent,
    noop,
    noop,
    async () => [],
    async () => [],
  )) as WorkflowResult;
  return { result, calls };
}

const ARGS = {
  plan: 'docs/plans/x-slice-plan.md',
  mode: 'live',
  commit: false,
};

describe('run-loop will not FINISH without an independent completeness audit', () => {
  test('a maker all_done becomes FINISHED only after the audit confirms complete', async () => {
    const { result, calls } = await runWorkflow(ARGS, (c) => {
      if (c.label.startsWith('live:slice'))
        return { status: 'all_done', slice: 'none', summary: 'nothing left' };
      if (c.label.startsWith('complete-check'))
        return {
          complete: true,
          unbuilt: [],
          summary: 'every slice built + tested',
        };
      throw new Error(`unexpected agent call: ${c.label}`);
    });
    expect(result.terminal.state).toBe('finished');
    // The audit MUST have been consulted before finishing - never trust the maker's word alone.
    expect(calls.some((c) => c.label.startsWith('complete-check'))).toBe(true);
  });

  test('a premature all_done with skipped work does NOT finish: the loop builds the owed slice', async () => {
    let makerCalls = 0;
    let auditCalls = 0;
    const { result, calls } = await runWorkflow(ARGS, (c) => {
      if (c.label.startsWith('live:slice')) {
        makerCalls += 1;
        // 1st maker wrongly claims done; the 2nd (handed the owed slice) builds it; the 3rd finds none left.
        if (makerCalls === 2)
          return {
            status: 'done',
            slice: 'owed-slice',
            summary: 'built the skipped slice for real',
            headline: 'built the owed slice',
            gate: 'green',
            iterations: 1,
          };
        return { status: 'all_done', slice: 'none', summary: 'claims done' };
      }
      if (c.label.startsWith('complete-check')) {
        auditCalls += 1;
        // 1st audit catches the skipped slice; the 2nd (after it is built) passes.
        return auditCalls === 1
          ? {
              complete: false,
              unbuilt: [
                {
                  slice: 'owed-slice',
                  gap: 'no code or tests in the live tree',
                },
              ],
              summary: 'a planned slice was skipped',
            }
          : { complete: true, unbuilt: [], summary: 'now genuinely complete' };
      }
      if (c.label.startsWith('check:')) return { pass: true, summary: 'ok' };
      throw new Error(`unexpected agent call: ${c.label}`);
    });
    expect(result.terminal.state).toBe('finished');
    expect(result.handled).toContain('owed-slice');
    // The owed slice from the audit must have been injected into a later maker's prompt.
    expect(
      calls.some(
        (c) =>
          c.label.startsWith('live:slice') &&
          c.prompt.includes('COMPLETENESS-AUDIT OVERRIDE') &&
          c.prompt.includes('owed-slice'),
      ),
    ).toBe(true);
  });

  test('a maker that keeps claiming done against the same owed set escalates to the human', async () => {
    const { result } = await runWorkflow(ARGS, (c) => {
      // Maker insists it is done; the auditor keeps finding the SAME slice unbuilt -> a real disagreement.
      if (c.label.startsWith('live:slice'))
        return { status: 'all_done', slice: 'none', summary: 'I say done' };
      if (c.label.startsWith('complete-check'))
        return {
          complete: false,
          unbuilt: [{ slice: 'A', gap: 'still missing' }],
          summary: 'still owed',
        };
      throw new Error(`unexpected agent call: ${c.label}`);
    });
    expect(result.terminal.state).toBe('blocked');
    expect(result.terminal.slice).toBe('A');
  });
});

describe('task and fix tiers', () => {
  test('mode: fix accepts a slice without calling the checker', async () => {
    let makers = 0;
    const { result, calls } = await runWorkflow(
      { ...ARGS, mode: 'fix' },
      (c) => {
        if (c.label.startsWith('live:slice')) {
          makers += 1;
          if (makers === 1)
            return {
              status: 'done',
              slice: 'doc-fix',
              summary: 'fixed a comment',
              headline: 'fixed a comment',
              gate: 'green',
              iterations: 1,
            };
          return { status: 'all_done', slice: 'none', summary: 'nothing left' };
        }
        if (c.label.startsWith('complete-check'))
          return {
            complete: true,
            unbuilt: [],
            summary: 'every slice built',
          };
        throw new Error(`unexpected agent call: ${c.label}`);
      },
    );
    expect(result.terminal.state).toBe('finished');
    expect(result.handled).toContain('doc-fix');
    expect(calls.some((c) => c.label.startsWith('check:'))).toBe(false);
  });

  test('mode: task still calls the checker (must not skip it)', async () => {
    let makers = 0;
    const { calls } = await runWorkflow({ ...ARGS, mode: 'task' }, (c) => {
      if (c.label.startsWith('live:slice')) {
        makers += 1;
        if (makers === 1)
          return {
            status: 'done',
            slice: 'small-task',
            summary: 'one sitting',
            headline: 'one sitting',
            gate: 'green',
            iterations: 1,
          };
        return { status: 'all_done', slice: 'none', summary: 'nothing left' };
      }
      if (c.label.startsWith('check:')) return { pass: true, summary: 'ok' };
      if (c.label.startsWith('complete-check'))
        return { complete: true, unbuilt: [], summary: 'every slice built' };
      throw new Error(`unexpected agent call: ${c.label}`);
    });
    expect(calls.some((c) => c.label.startsWith('check:'))).toBe(true);
  });
});
