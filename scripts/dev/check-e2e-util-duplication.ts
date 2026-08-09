#!/usr/bin/env bun
/**
 * check-e2e-util-duplication.ts - the e2e suite's helper-duplication gate.
 *
 * `e2e/` sits outside every workspace: no eslint config covers it and no
 * tsconfig includes it, so nothing in the repo notices when a spec keeps a
 * private copy of a helper `e2e/utils` already exports. Two copies of the
 * same helper are the silent-drift bug class: changing the shared one moves
 * one suite and leaves the other asserting the old behavior, with nothing
 * turning red. It happened for real - `monthFirst`, the run-relative month
 * anchor the receipt-first period grid is built from, existed identically in
 * `e2e/utils/receipt-first-staging.ts` and in the journey spec, so the docs
 * captures and the journey e2e could have disagreed about which periods are
 * backdated without either failing.
 *
 * The rule: no file under `e2e/` may DECLARE a value (function, const, let,
 * class) whose name a DIFFERENT file in `e2e/utils/` already exports. Import
 * it instead, or give the local one a name of its own.
 *
 * Runner: `scripts/dev/verify.sh` (the loop gate's G1 static leg) runs this
 * after self-testing it with check-e2e-util-duplication.test.ts, on the same
 * reasoning as the SQL scanner: a detector that quietly stops matching is
 * worse than no detector, because it reads as green.
 *
 * Usage: bun scripts/dev/check-e2e-util-duplication.ts [e2e-root]
 * Exit codes: 0 = clean, 1 = duplicated helper(s).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Directories with no hand-written source: build output and binary assets. */
const SKIP_DIRS = new Set([
  'node_modules',
  'playwright-report',
  'test-results',
  'screenshots',
  'storage',
]);

/** A value export of a util module: `export function x` / `export const x`. */
const UTIL_EXPORT =
  /^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/;

/** Any value declaration, at any nesting depth. */
const DECLARATION =
  /^[ \t]*(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/;

export interface DuplicateDeclaration {
  /** Declaring file, relative to the scanned root. */
  file: string;
  /** 1-indexed line of the declaration. */
  line: number;
  symbol: string;
  /** The util module that already exports `symbol`, relative to the root. */
  owner: string;
}

/** Every `.ts` file under `dir`, recursively, skipping generated trees. */
function listTsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    if (SKIP_DIRS.has(entry)) return [];
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return listTsFiles(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

/**
 * Remove comment bodies line by line, preserving the line count so reported
 * line numbers stay true. Without this, a declaration quoted inside a doc
 * block would read as a real one.
 *
 * String literals are skipped over rather than parsed, so the comment
 * openers that live inside ordinary test strings - `//` in a URL, `/*` in a
 * glob - cannot swallow the real code around them.
 */
function stripComments(source: string): string[] {
  let inBlock = false;
  return source.split('\n').map((line) => {
    let out = '';
    let quote: string | null = null;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      const next = line[i + 1];
      if (inBlock) {
        if (char === '*' && next === '/') {
          inBlock = false;
          i++;
        }
        continue;
      }
      if (quote !== null) {
        out += char;
        if (char === '\\') {
          out += next ?? '';
          i++;
        } else if (char === quote) {
          quote = null;
        }
        continue;
      }
      if (char === '"' || char === "'" || char === '`') {
        quote = char;
        out += char;
      } else if (char === '/' && next === '/') {
        return out; // line comment: the rest of the line is prose
      } else if (char === '/' && next === '*') {
        inBlock = true;
        i++;
      } else {
        out += char;
      }
    }
    return out;
  });
}

/**
 * Find declarations that shadow a `e2e/utils` value export.
 *
 * @param root - the e2e directory to scan.
 */
export function findDuplicatedUtilExports(
  root: string,
): DuplicateDeclaration[] {
  const files = listTsFiles(root);
  const utilFiles = files.filter((file) =>
    relative(root, file).startsWith(`utils${sep}`),
  );

  const owners = new Map<string, string>();
  for (const file of utilFiles) {
    for (const line of stripComments(readFileSync(file, 'utf8'))) {
      const match = UTIL_EXPORT.exec(line);
      if (match) owners.set(match[1], file);
    }
  }

  const duplicates: DuplicateDeclaration[] = [];
  for (const file of files) {
    const lines = stripComments(readFileSync(file, 'utf8'));
    lines.forEach((line, index) => {
      const match = DECLARATION.exec(line);
      if (!match) return;
      const owner = owners.get(match[1]);
      // The owner's own export line is the definition, not a duplicate.
      if (!owner || owner === file) return;
      duplicates.push({
        file: relative(root, file),
        line: index + 1,
        symbol: match[1],
        owner: relative(root, owner),
      });
    });
  }
  return duplicates;
}

if (import.meta.main) {
  const root = process.argv[2] ?? join(import.meta.dir, '../../e2e');
  const duplicates = findDuplicatedUtilExports(root);
  if (duplicates.length === 0) {
    console.log('✅ e2e helpers: no spec re-declares an e2e/utils export');
    process.exit(0);
  }
  console.error(
    `❌ ${duplicates.length} e2e helper(s) duplicated from e2e/utils:`,
  );
  for (const d of duplicates) {
    console.error(
      `   ${d.file}:${d.line}  ${d.symbol}  (exported by ${d.owner})`,
    );
  }
  console.error(
    '\n   Import the shared one instead of keeping a private copy, or rename the\n' +
      '   local declaration. Two copies drift silently: nothing type-checks or\n' +
      '   lints e2e/, so the suites can end up disagreeing with nothing red.',
  );
  process.exit(1);
}
