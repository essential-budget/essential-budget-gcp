/**
 * app-boundaries.ts - the rules behind the admin-app tripwires (D74, D76) and
 * the run-it doc:
 *
 *   1. `apps/admin` is never deployed: no workflow file may name it, it has
 *      no Dockerfile, and its package.json has no `deploy*` script
 *      (admin-no-deploy.test.ts, requirement R3).
 *   2. The product apps and the admin app never import each other
 *      (app-dependency-direction.test.ts, requirement R4), and the staff-only
 *      shapes stay out of the product: `apps/mobile/src` never mentions
 *      `is_staff`, `isStaff`, `/api/admin/` or `admin-shared`, and
 *      `packages/shared/src` never carries `is_staff` or an `internal`
 *      message visibility (support tickets A1, requirement R5;
 *      `findForbiddenContent`).
 *   3. The root commands `docs/admin/admin-app.md` tells the operator to run
 *      exist and do what the doc says (admin-no-deploy.test.ts, requirement
 *      R14; `findUnresolvedRootCommands`).
 *
 * The rules are pure functions over an in-memory file list, so each test can
 * feed a synthetic offending file through them and prove they still bite. A
 * detector nobody has seen fail reads as green whether or not it works, which
 * is why every tripwire in this repository self-checks before its clean
 * result is trusted (sql-security-scanner.test.ts, secret-scan.sh). The one
 * function that touches the disk, `readFileTree`, is here so both tests share
 * a single listing (and a single definition of "unreadable").
 *
 * Paths are repo-relative POSIX strings throughout, so the relative-import
 * resolution below never depends on the machine the test runs on.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { posix } from 'node:path';

/** One file as the rules see it: where it is, and what it says. */
export interface FileEntry {
  /** Repo-relative POSIX path, e.g. `apps/mobile/src/App.tsx`. */
  path: string;
  content: string;
}

/** A rule violation, precise enough to fix without re-running the scan. */
export interface Hit {
  path: string;
  /** 1-based line of the offending text. */
  line: number;
  /** The text that matched: the pattern for mentions, the specifier for imports. */
  match: string;
  /** Why it is a hit (which pattern, or which boundary the import crossed). */
  reason: string;
}

/** Rules for `findImportsCrossing`. */
export interface ImportRules {
  /**
   * Substrings no import may carry, matched against the raw specifier AND,
   * for a relative specifier, the repo-relative path it resolves to. Matching
   * the resolved path is what catches `../../admin/src/x` from a mobile file:
   * the raw text never says `apps/admin`, the resolved path does.
   */
  forbidden: string[];
  /**
   * Repo-relative directory (with or without a trailing slash) that every
   * RELATIVE import must resolve inside. Package specifiers are never
   * contained (they are judged by `forbidden` alone).
   */
  containWithin?: string;
}

function lineOf(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) if (content.charCodeAt(i) === 10) line++;
  return line;
}

/**
 * What `findForbiddenContent` looks for: a plain substring (case-sensitive,
 * matched line by line) or a RegExp (its own flags kept, e.g. `i`; matched
 * against the WHOLE file, so a
 * shape that spans lines - `visibility: z.enum([\n  'public',\n  'internal',\n])`
 * - is still one hit).
 */
export type ContentPattern = string | RegExp;

function withGlobalFlag(re: RegExp): RegExp {
  return re.flags.includes('g') ? re : new RegExp(re.source, `${re.flags}g`);
}

/**
 * Every file in `files` whose content carries one of `patterns`: one hit per
 * (file, line, pattern) for a substring, one per match for a RegExp. Plain
 * text, not tokens: the SQL string `is_staff` inside a template literal and
 * the word in a comment are hits too, which is the safe direction for a
 * tripwire (a false red is visible; a false green is not).
 */
export function findForbiddenContent(
  files: FileEntry[],
  patterns: ContentPattern[],
): Hit[] {
  const hits: Hit[] = [];
  for (const file of files) {
    const fileHits: Hit[] = [];
    const lines = file.content.split('\n');
    for (const pattern of patterns) {
      if (typeof pattern === 'string') {
        lines.forEach((text, i) => {
          if (text.includes(pattern)) {
            fileHits.push({
              path: file.path,
              line: i + 1,
              match: pattern,
              reason: `mentions ${pattern}`,
            });
          }
        });
        continue;
      }
      for (const m of file.content.matchAll(withGlobalFlag(pattern))) {
        fileHits.push({
          path: file.path,
          line: lineOf(file.content, m.index ?? 0),
          match: m[0],
          reason: `matches ${pattern}`,
        });
      }
    }
    // Reported in file order (line, then pattern order), as a reader scans.
    hits.push(...fileHits.sort((a, b) => a.line - b.line));
  }
  return hits;
}

/**
 * Module specifiers a TypeScript/JavaScript file pulls in: static `import`
 * and `export ... from`, `require()` and dynamic `import()`. Comments are not
 * stripped: a commented-out crossing still trips the wire, and that is the
 * safe direction for a tripwire (a false red is visible; a false green is
 * not).
 */
export function extractImportSpecifiers(
  content: string,
): { specifier: string; line: number }[] {
  const out: { specifier: string; line: number }[] = [];
  const re =
    /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"\n]+)['"]|\bimport\s*['"]([^'"\n]+)['"]|\b(?:require|import)\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g;
  for (const m of content.matchAll(re)) {
    const specifier = m[1] ?? m[2] ?? m[3];
    if (specifier === undefined) continue;
    out.push({ specifier, line: lineOf(content, m.index ?? 0) });
  }
  return out;
}

function isRelative(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../');
}

/** Repo-relative path a relative specifier resolves to, from `fromPath`. */
function resolveRelative(fromPath: string, specifier: string): string {
  return posix.normalize(posix.join(posix.dirname(fromPath), specifier));
}

function withSlash(dir: string): string {
  return dir.endsWith('/') ? dir : `${dir}/`;
}

/**
 * Every import in `files` that crosses a boundary in `rules`. One hit per
 * offending import (the first reason that applies).
 */
export function findImportsCrossing(
  files: FileEntry[],
  rules: ImportRules,
): Hit[] {
  const hits: Hit[] = [];
  const inside = rules.containWithin ? withSlash(rules.containWithin) : null;
  for (const file of files) {
    for (const { specifier, line } of extractImportSpecifiers(file.content)) {
      const resolved = isRelative(specifier)
        ? resolveRelative(file.path, specifier)
        : null;
      const forbidden = rules.forbidden.find(
        (f) => specifier.includes(f) || (resolved?.includes(f) ?? false),
      );
      if (forbidden !== undefined) {
        hits.push({
          path: file.path,
          line,
          match: specifier,
          reason: `imports ${forbidden}`,
        });
        continue;
      }
      if (inside && resolved !== null && !resolved.startsWith(inside)) {
        hits.push({
          path: file.path,
          line,
          match: specifier,
          reason: `resolves to ${resolved}, outside ${inside}`,
        });
      }
    }
  }
  return hits;
}

/** Script names in a package.json that start with `deploy`. */
export function findDeployScripts(pkgJson: {
  scripts?: Record<string, string>;
}): string[] {
  return Object.keys(pkgJson.scripts ?? {}).filter((name) =>
    name.startsWith('deploy'),
  );
}

/**
 * The `bun run <script> ...` commands a doc tells the operator to run from
 * the repository root, checked against the root package.json scripts
 * (admin-no-deploy.test.ts, requirement R14: the checker follows the doc on a
 * clean machine and finds no missing step). Only fenced ```bash blocks that
 * carry the marker line `# from the repository root` are read; commands
 * elsewhere are the workspace's own. A hit is a command whose script does
 * not exist at the root, or one that passes `--filter` to a script that is
 * not a `turbo run`: bun appends extra arguments to the script's command, so
 * `--filter` only means something when that command is turbo (the root `dev`
 * is `dev.sh`, which silently ignores it and starts the product stack).
 */
export function findUnresolvedRootCommands(
  doc: FileEntry,
  rootScripts: Record<string, string>,
): Hit[] {
  const hits: Hit[] = [];
  const lines = doc.content.split('\n');
  let inBash = false;
  let block: { start: number; lines: string[] } | null = null;
  const flush = (): void => {
    if (!block || !block.lines.includes('# from the repository root')) return;
    block.lines.forEach((raw, i) => {
      const command = raw.replace(/\s+#.*$/, '').trim();
      const m = /^bun run (\S+)(.*)$/.exec(command);
      if (!m) return;
      const [, name, args] = m;
      const line = block!.start + i + 1;
      const script = rootScripts[name];
      if (script === undefined) {
        hits.push({
          path: doc.path,
          line,
          match: command,
          reason: `no root script named ${name}`,
        });
      } else if (args.includes('--filter') && !script.startsWith('turbo run')) {
        hits.push({
          path: doc.path,
          line,
          match: command,
          reason: `--filter passed to root script ${name}, which is not a turbo run (${script})`,
        });
      }
    });
  };
  lines.forEach((text, index) => {
    if (!inBash && text.trim() === '```bash') {
      inBash = true;
      block = { start: index + 1, lines: [] };
    } else if (inBash && text.trim() === '```') {
      flush();
      inBash = false;
      block = null;
    } else if (inBash && block) {
      block.lines.push(text);
    }
  });
  return hits;
}

/**
 * Dependency names a package.json declares, across every dependency field.
 */
export function declaredDependencies(pkgJson: {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}): string[] {
  return [
    pkgJson.dependencies,
    pkgJson.devDependencies,
    pkgJson.peerDependencies,
    pkgJson.optionalDependencies,
  ].flatMap((field) => Object.keys(field ?? {}));
}

/**
 * Every regular file under `dir` (recursive, all extensions), as entries whose
 * `path` is `dir` joined with the file's relative location - so passing a
 * repo-relative `dir` from the repo root yields repo-relative paths. Throws
 * when `dir` cannot be read; returns `[]` when it is empty. The caller decides
 * whether empty is acceptable (for a tripwire it is not: a check that cannot
 * see is not green).
 */
export function readFileTree(
  dir: string,
  options: { extensions?: string[] } = {},
): FileEntry[] {
  const out: FileEntry[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current).sort()) {
      const full = posix.join(current, name);
      if (statSync(full).isDirectory()) {
        walk(full);
        continue;
      }
      if (
        options.extensions &&
        !options.extensions.some((ext) => name.endsWith(ext))
      ) {
        continue;
      }
      out.push({ path: full, content: readFileSync(full, 'utf8') });
    }
  };
  walk(dir);
  return out;
}
