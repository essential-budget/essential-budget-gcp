/**
 * Tests for `applyStartOffsetRepair` - the diff-coverage gate's repair for
 * Vitest's racy per-module `startOffset` (see the module header for the defect).
 *
 * The load-bearing assertions are the two ORDER tests: the repair has to produce
 * the same offset whether the truthful coverage file is read before or after the
 * one that fell back to 0, because coverage files are read under `Promise.all`
 * and the order is a race. Order-dependence is the entire bug.
 *
 * Mutation-checked: deleting the `Math.max` in remapCoverage (passing
 * wrapperLength through) fails "repairs a 0 recorded AFTER the real offset", and
 * dropping the `trueStartOffset.clear()` fails "does not carry an offset across
 * a project/environment boundary".
 *
 * Run: bun test scripts/dev/v8-coverage-startoffset-fix.test.ts (also run by
 * diff-coverage.sh).
 */

import { describe, it, expect } from 'bun:test';
// @ts-expect-error - plain .mjs so the Vitest worker imports it untransformed
import { applyStartOffsetRepair } from './v8-coverage-startoffset-repair.mjs';

const MODULE = 'file:///repo/src/Page.tsx';
const WRAPPER = 209; // Vitest's module prologue, the truthful offset

interface RemapCall {
  filename: string;
  wrapperLength: number;
}

/**
 * A stand-in for the real provider: records what `remapCoverage` was asked to
 * subtract, and lets a test drive `readCoverageFiles` with chosen coverage
 * payloads in a chosen order.
 */
function stubProvider() {
  const remapCalls: RemapCall[] = [];
  const provider = {
    remapCalls,
    // Drives the callbacks the way the real readCoverageFiles does, then
    // converts - which is when remapCoverage runs, inside onFinished.
    async readCoverageFiles({
      onFileRead,
      onFinished,
    }: {
      onFileRead: (c: unknown) => void;
      onFinished: (p: unknown, e: string) => Promise<void>;
    }) {
      for (const payload of provider.payloads) {
        if (payload === '__finish__') {
          await onFinished({}, 'jsdom');
          continue;
        }
        onFileRead(payload);
      }
      await onFinished({}, 'jsdom');
    },
    remapCoverage(filename: string, wrapperLength: number) {
      remapCalls.push({ filename, wrapperLength });
      return {};
    },
    payloads: [] as unknown[],
    /** What the provider would remap for `url` after reading `payloads`. */
    async run(urls: string[] = [MODULE]) {
      const patched = applyStartOffsetRepair(provider);
      await patched.readCoverageFiles({
        onFileRead: () => {},
        onFinished: async () => {
          for (const url of urls) patched.remapCoverage(url, 0, {}, []);
        },
      });
      return remapCalls;
    },
  };
  return provider;
}

const coverageFile = (url: string, startOffset: number) => ({
  result: [{ url, startOffset, functions: [] }],
});

describe('applyStartOffsetRepair', () => {
  it('repairs a 0 recorded AFTER the real offset (the failing race)', async () => {
    const p = stubProvider();
    p.payloads = [coverageFile(MODULE, WRAPPER), coverageFile(MODULE, 0)];
    const calls = await p.run();
    expect(calls).toHaveLength(1);
    expect(calls[0].wrapperLength).toBe(WRAPPER);
  });

  it('keeps the real offset when the 0 is recorded FIRST (the passing race)', async () => {
    const p = stubProvider();
    p.payloads = [coverageFile(MODULE, 0), coverageFile(MODULE, WRAPPER)];
    const calls = await p.run();
    expect(calls[0].wrapperLength).toBe(WRAPPER);
  });

  it('leaves a module recorded consistently at 0 alone', async () => {
    // Not every module is wrapped. A module only ever seen at 0 must stay at 0,
    // or the repair would shift correct coverage the way the defect does.
    const p = stubProvider();
    p.payloads = [coverageFile(MODULE, 0), coverageFile(MODULE, 0)];
    const calls = await p.run();
    expect(calls[0].wrapperLength).toBe(0);
  });

  it('leaves an untested file (never in any coverage payload) at 0', async () => {
    // getCoverageMapForUncoveredFiles remaps with wrapperLength 0 for files no
    // test loaded; they have no recorded offset and must not inherit another's.
    const p = stubProvider();
    p.payloads = [coverageFile(MODULE, WRAPPER)];
    const calls = await p.run(['file:///repo/src/NeverLoaded.tsx']);
    expect(calls[0].wrapperLength).toBe(0);
  });

  it('does not let one module lend its offset to another', async () => {
    const other = 'file:///repo/src/Other.tsx';
    const p = stubProvider();
    p.payloads = [coverageFile(MODULE, WRAPPER), coverageFile(other, 0)];
    const calls = await p.run([MODULE, other]);
    expect(calls[0].wrapperLength).toBe(WRAPPER);
    expect(calls[1].wrapperLength).toBe(0);
  });

  it('does not carry an offset across a project/environment boundary', async () => {
    // Source maps change with project and transform mode, so the provider
    // converts per group. An offset measured in one group must not be applied
    // to the next, where the generated code differs.
    const p = stubProvider();
    p.payloads = [coverageFile(MODULE, WRAPPER), '__finish__'];
    const calls = await p.run();
    expect(calls).toHaveLength(2); // one remap per onFinished
    expect(calls[0].wrapperLength).toBe(WRAPPER); // first group: repaired
    expect(calls[1].wrapperLength).toBe(0); // second group: tally cleared
  });

  it('matches a percent-encoded coverage URL to its decoded remap filename', async () => {
    const encoded = 'file:///repo/src/My%20Page.tsx';
    const p = stubProvider();
    p.payloads = [coverageFile(encoded, WRAPPER)];
    const calls = await p.run(['file:///repo/src/My Page.tsx']);
    expect(calls[0].wrapperLength).toBe(WRAPPER);
  });

  it('never lowers an offset the provider already supplies', async () => {
    const p = stubProvider();
    p.payloads = [coverageFile(MODULE, 0)];
    const patched = applyStartOffsetRepair(p);
    await patched.readCoverageFiles({
      onFileRead: () => {},
      onFinished: async () => {
        patched.remapCoverage(MODULE, WRAPPER, {}, []);
      },
    });
    expect(p.remapCalls[0].wrapperLength).toBe(WRAPPER);
  });
});
