/**
 * v8-coverage-startoffset-fix.mjs - a drop-in replacement for Vitest's `v8`
 * coverage provider that repairs each module's `startOffset` before V8 byte
 * ranges are mapped back onto source lines.
 *
 * WHY THIS EXISTS
 *
 * V8 records coverage as byte offsets into the module's GENERATED code, which
 * Vitest wraps in a 209-byte prologue. To map a range back to a source line the
 * provider must subtract that prologue length, which it carries per module as
 * `startOffset`. The runtime reads it from the worker's module-execution table:
 *
 *   // @vitest/coverage-v8@4.0.18, dist/index.js, takeCoverage()
 *   startOffset: options?.moduleExecutionInfo?.get(...)?.startOffset || 0
 *
 * A worker that reached the module through a DYNAMIC import (a `lazy(() =>
 * import(...))` route component, say) has no entry in that table, so it records
 * `startOffset: 0` for a module whose ranges nonetheless include the prologue.
 * The same module therefore arrives from different test files with different,
 * contradictory offsets - verified in this repo: `RecipeDetailPage.tsx` is
 * recorded at 209 by its own test and at 0 by `TabsContainer.test.tsx`, both
 * with an identical top-level `endOffset` of 58715, which is what proves the
 * ranges share one coordinate system and only the label disagrees.
 *
 * The merge then keeps whichever value was read LAST:
 *
 *   // @vitest/coverage-v8@4.0.18, dist/provider.js, generateCoverage()
 *   merged.result.forEach((result) => {
 *     if (!result.startOffset) {
 *       const original = coverage.result.find((r) => r.url === result.url);
 *       result.startOffset = original?.startOffset || 0;
 *     }
 *   });
 *
 * Coverage files are read under `Promise.all`, so "last" is a race. When the 0
 * wins, EVERY range for that module is remapped 209 characters off and lands on
 * unrelated statements. It does not look like corruption, it looks like a
 * coverage gap: observed on the same command, one run reported the component
 * function at 36 calls and its `useEffect` at 36, the next reported 1 and 0 for
 * a run that had rendered it 36 times.
 *
 * THE REPAIR
 *
 * Remember the largest `startOffset` seen for each module across every coverage
 * file, and use that when remapping. Taking the max is correct rather than
 * merely convenient: `0` is a FALLBACK for "this worker did not record one",
 * never a measurement, so a real prologue length always wins over it. Two real
 * lengths never conflict, because the generated code is identical - only one
 * transform of a module exists per environment, and the tally is cleared at each
 * project/environment boundary so two environments can never borrow each
 * other's.
 *
 * Untested files (`getCoverageMapForUncoveredFiles`) never appear in a coverage
 * file, so they have no remembered offset and keep the 0 the provider passes,
 * which is the right answer for a module that was never wrapped or executed.
 *
 * WHY A CUSTOM PROVIDER RATHER THAN A PATCH
 *
 * `coverage.customProviderModule` is a supported Vitest extension point, so this
 * survives `bun install` in a way an edited `node_modules` does not. It wraps
 * the real provider instead of copying it, so everything except the offset
 * lookup remains the upstream implementation, and it can be deleted whole once
 * the defect is fixed upstream.
 *
 * Wired in by scripts/dev/diff-coverage.sh. The repair itself lives in the
 * dependency-free v8-coverage-startoffset-repair.mjs so its self-test
 * (scripts/dev/v8-coverage-startoffset-fix.test.ts) can load it without
 * `@vitest/coverage-v8`.
 */
import v8 from '@vitest/coverage-v8';
import { applyStartOffsetRepair } from './v8-coverage-startoffset-repair.mjs';

export default {
  ...v8,
  async getProvider() {
    return applyStartOffsetRepair(await v8.getProvider());
  },
};
