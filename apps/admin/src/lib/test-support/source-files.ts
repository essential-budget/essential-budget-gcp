import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Test support: the shipped source tree under `src/` as data, for the scans
// that fail the build on a forbidden pattern (browser storage, an env-var
// read of the admin key). One listing shared by every scan, so a second scan
// cannot quietly walk a different set of files than the first.

/** `apps/admin/src`, resolved from this file's location. */
export const SRC_ROOT = fileURLToPath(new URL('../..', import.meta.url));

export interface SourceFile {
  /** Relative to the scanned root, forward slashes as the OS gives them. */
  path: string;
  content: string;
}

/** `.ts`/`.tsx` that ships; test files are not built and are skipped. */
export function isShippedSource(name: string): boolean {
  return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name);
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return isShippedSource(entry.name) ? [full] : [];
  });
}

/** Absolute paths of every shipped source file under `root`. */
export function listShippedSourcePaths(root: string = SRC_ROOT): string[] {
  return walk(root);
}

/** Every shipped source file under `root`, read, with root-relative paths. */
export function readShippedSources(root: string = SRC_ROOT): SourceFile[] {
  return listShippedSourcePaths(root).map((path) => ({
    path: relative(root, path),
    content: readFileSync(path, 'utf8'),
  }));
}
