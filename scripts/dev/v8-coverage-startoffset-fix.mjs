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
 * Wired in by scripts/dev/diff-coverage.sh. Tested by
 * scripts/dev/v8-coverage-startoffset-fix.test.ts.
 */
import v8 from '@vitest/coverage-v8';

/** Coverage files key modules by URL; `remapCoverage` receives it decoded. */
const normalizeUrl = (url) => {
  try {
    return decodeURIComponent(url);
  } catch {
    return url; // a malformed escape is not worth failing coverage over
  }
};

/**
 * Wrap a v8 coverage provider so remapping uses the largest `startOffset` any
 * test file recorded for a module, instead of whichever one was read last.
 * Mutates and returns the provider it is given. Exported for direct unit
 * testing (v8-coverage-startoffset-fix.test.ts).
 */
export function applyStartOffsetRepair(provider) {
  /** module URL -> largest startOffset seen in the current project/environment */
  const trueStartOffset = new Map();

  const readCoverageFiles = provider.readCoverageFiles.bind(provider);
  const remapCoverage = provider.remapCoverage.bind(provider);

  provider.readCoverageFiles = (options) =>
    readCoverageFiles({
      ...options,
      onFileRead(coverage) {
        for (const entry of coverage?.result ?? []) {
          if (!entry?.url) continue;
          const key = normalizeUrl(entry.url);
          const recorded = entry.startOffset ?? 0;
          if (recorded > (trueStartOffset.get(key) ?? 0)) {
            trueStartOffset.set(key, recorded);
          }
        }
        return options.onFileRead(coverage);
      },
      async onFinished(project, environment) {
        try {
          return await options.onFinished(project, environment);
        } finally {
          // Offsets belong to one transform. Source maps change with project and
          // transform mode, which is why the provider converts per group; the
          // tally has to reset on the same boundary.
          trueStartOffset.clear();
        }
      },
    });

  provider.remapCoverage = (filename, wrapperLength, result, functions) =>
    remapCoverage(
      filename,
      Math.max(
        wrapperLength ?? 0,
        trueStartOffset.get(normalizeUrl(filename)) ?? 0,
      ),
      result,
      functions,
    );

  return provider;
}

export default {
  ...v8,
  async getProvider() {
    return applyStartOffsetRepair(await v8.getProvider());
  },
};
