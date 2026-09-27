/**
 * v8-coverage-startoffset-repair.mjs - the pure `startOffset` repair used by
 * the diff-coverage gate's custom coverage provider
 * (v8-coverage-startoffset-fix.mjs, whose header documents the Vitest defect).
 *
 * WHY A SEPARATE MODULE. This file imports nothing, so its self-test
 * (v8-coverage-startoffset-fix.test.ts, run by diff-coverage.sh under
 * `bun test`) can load it on any runtime. The provider module imports
 * `@vitest/coverage-v8`, which since 4.1.11 opens a `node:inspector` session
 * at import time; Bun older than the repo's pinned 1.3 does not implement
 * `node:inspector`, so a self-test that imported the provider failed before
 * running a single assertion and turned the whole coverage leg red on a
 * machine whose Bun lagged the pin. The provider itself only ever runs inside
 * Vitest's Node workers, where the import is fine.
 */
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
