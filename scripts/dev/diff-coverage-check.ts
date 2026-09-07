#!/usr/bin/env bun
/**
 * diff-coverage-check.ts - the loop's "every new line is tested" gate (deliverable #2).
 *
 * Fails (exit 1) if any NEW or CHANGED executable line of source is not hit by a test.
 * This is the mechanical version of James's rule: all newly written code must have
 * automated tests that validate it. See docs/core-platform/development/loop-driven-development.md.
 *
 * Usage:
 *   bun scripts/dev/diff-coverage-check.ts --base <ref> <root>=<lcov> [<root>=<lcov> ...]
 * where <root> is the workspace dir the lcov's SF paths are relative to, e.g.
 *   bun scripts/dev/diff-coverage-check.ts --base HEAD apps/backend=apps/backend/coverage/lcov.info
 *
 * Rules:
 *   - An added line that lcov marks executable (DA) with 0 hits -> UNCOVERED -> fail.
 *   - A changed source file with NO coverage data at all (no test loaded it) -> fail,
 *     unless the file carries a `coverage-ignore-file` marker (for type-only files),
 *     or every changed CODE line is declarative route-shell wiring (a top-level
 *     router/tabs container that can only be exercised by e2e; see
 *     `isDeclarativeRouteShellLine`).
 *   - Non-executable added lines (comments, types, blanks) are ignored: they never
 *     appear as DA records.
 *   - Formatter-moved lines (a re-indent, or a prettier re-wrap whose pieces join
 *     back into one removed line of the SAME hunk) are not new code and are not
 *     gated (see `reflowedLines`); any edit inside the line keeps it gated, and
 *     code moved past an unchanged line (into another hunk) does not pair and
 *     stays gated. A move INSIDE one hunk (a statement wrapped in a new `if`)
 *     still pairs: it is the same shape as the wrapper the rule exists for.
 *   - Lines bun's (V8) coverage provably mis-reports as DA:0 are exempted by
 *     `coverageExemptLines` (see that function). The exemption is narrow and only
 *     fires when execution provably reached the line, so real gaps still fail.
 */
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';

const sh = (cmd: string): string => {
  try {
    return execSync(cmd, {
      shell: '/bin/bash',
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return '';
  }
};

/**
 * Lines the gate must NOT require coverage for, because bun's (V8) coverage
 * mis-reports them as DA:0 even though they executed:
 *
 *  - Rule 1 (multi-line tagged-template continuation): bun does not credit the
 *    closing-backtick line of a multi-line TAGGED template (e.g. a `this.sqlClient`
 *    ...`` query) nor a `return` on the very next line. A character lexer that
 *    tracks string / comment / template state finds the real template boundaries
 *    (so a backtick inside a string or comment can never trigger this), and the
 *    exemption fires ONLY when the template's OPENING line is covered: if the
 *    tag/await ran, synchronous control flow provably reached the close line and
 *    the `return` after it, so a DA:0 there is provably bun's false-negative, not
 *    an untested line. Nothing else after the template is exempted.
 *  - Rule 1b (return after an executed `await`-call statement): bun likewise
 *    sometimes records DA:0 for a `return` on the line right after an
 *    `await foo(...)` expression-statement, even though the await ran (the await
 *    line shows many hits, the next return shows 0, no branch between them). The
 *    await is a STATEMENT (its whole line is `await ...;`, not an `if (await ...)`
 *    condition), so synchronous control flow provably reaches the return; the
 *    DA:0 is bun's false-negative. Fires ONLY when the await line itself is
 *    covered. A branch after the await (`if`, `?:`, `&&`) is never exempted.
 *  - Rule 2 (closing-structure line): a line that is only closing punctuation
 *    (`}`, `)`, `]`, `;`, `,`, a lone backtick) is structural, not an executable
 *    target; mainstream coverage tools never count it.
 *
 * SAFE: a genuinely untested line (a call, a body statement, a return with no
 * covered multi-line template directly above it) is never exempted, so real gaps
 * still fail. Exported for direct unit testing (diff-coverage-check.test.ts).
 *
 * Known limitation (accepted): the lexer does not parse regex literals, so a
 * regex whose source contains a backtick immediately after a word char (e.g.
 * `/x`/`) could be mis-read as a template open. This shape is essentially never
 * written (the repo's backtick-regexes are markdown fences, where the char before
 * the backtick is `/` or an escape, so none qualify), and it would only matter
 * with a second such construct plus a covered open line. Not handled, to avoid
 * the regex-vs-division ambiguity introducing new bugs in the safety net.
 */
/**
 * Did the STATEMENT that opens a multi-line tagged template execute? The
 * template's backtick can sit on a continuation line (e.g.
 * `const rows = await this.sqlClient<Generic>` <newline> `` `...` ``), and bun
 * sometimes records the backtick continuation line as DA:0 while the statement
 * START (the assignment/await) is covered - and, separately, lcov merge can key
 * the backtick line's hit count under a different SF path so it reads as
 * undefined for this file. So we treat the template as executed if the backtick
 * line OR any line of its contiguous statement lead-in directly above it is
 * covered. The lead-in is bounded (<= 6 lines) and stops at a statement boundary
 * (a line ending in `;`, `{`, or `}`), so this never reaches up into an
 * unrelated earlier statement.
 */
function templateOpenStatementCovered(
  src: string[],
  cov: Map<number, number>,
  openLine: number,
): boolean {
  if ((cov.get(openLine) ?? 0) > 0) return true;
  for (let ln = openLine - 1, steps = 0; ln >= 1 && steps < 6; ln--, steps++) {
    const code = src[ln - 1]
      .replace(/\/\*.*?\*\//g, '')
      .replace(/\/\/.*$/, '')
      .trimEnd();
    if (code.trim() === '') continue;
    // A line ending in `;` `{` or `}` is the END of a PRIOR statement (or a block
    // boundary), so the template's own statement starts BELOW it. Stop here WITHOUT
    // crediting that prior statement's coverage, so we never borrow an unrelated
    // covered line's hit count.
    if (/[;{}]$/.test(code)) break;
    if ((cov.get(ln) ?? 0) > 0) return true;
  }
  return false;
}

/**
 * A line INSIDE an executed multi-line tagged template is provably executed
 * when every `${...}` interpolation on it is a branch-free simple expression
 * (a bare identifier or member path like `pgUserId` / `t.date`): the template
 * text and such interpolations evaluate atomically with the tag call and
 * cannot hide an unexecuted arm. Anything else on the line (a call, a
 * ternary, a nested template, or an interpolation spanning lines) disqualifies
 * it, so those lines keep the normal DA requirement. Exported for direct unit
 * testing (diff-coverage-check.test.ts).
 */
export function isBranchFreeTemplateLine(line: string): boolean {
  const stripped = line.replace(
    /\$\{\s*[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*\s*\}/g,
    '',
  );
  return !stripped.includes('${');
}

export function coverageExemptLines(
  src: string[],
  cov: Map<number, number>,
): Set<number> {
  const exempt = new Set<number>();

  // Rule 1: the continuation of an EXECUTED multi-line tagged-template literal.
  // A character lexer tracks string / line-comment / block-comment / template
  // state across the whole file, so a backtick inside a string or a comment can
  // NEVER masquerade as a template delimiter (that fragility could otherwise
  // exempt an unrelated untested line - the whole point is to not mask real gaps).
  let mode: 'code' | 'block' = 'code'; // block = inside a /* ... */ comment
  let tmplOpen: number | null = null; // 1-indexed line a multi-line template opened on
  let tmplTagged = false;
  for (let i = 0; i < src.length; i++) {
    const line = src[i];
    const lineNo = i + 1;
    let j = 0;
    while (j < line.length) {
      if (tmplOpen !== null) {
        // Inside a template literal: find its unescaped closing backtick.
        const c = line[j];
        if (c === '\\') {
          j += 2;
        } else if (c === '$' && line[j + 1] === '{') {
          // Skip a ${ ... } interpolation (balanced braces on this line).
          j += 2;
          let depth = 1;
          while (j < line.length && depth > 0) {
            if (line[j] === '{') depth++;
            else if (line[j] === '}') depth--;
            j++;
          }
        } else if (c === '`') {
          const closeLine = lineNo;
          // Only a MULTI-line template, whose opening line actually executed: if
          // the tag/await ran, synchronous control flow provably reached the
          // close line and a `return` right after it, so a DA:0 there is provably
          // bun's false-negative, not an untested line.
          if (
            tmplTagged &&
            tmplOpen < closeLine &&
            templateOpenStatementCovered(src, cov, tmplOpen)
          ) {
            // MIDDLE lines of the executed template: template text evaluates
            // atomically with the tag call, so a middle line whose
            // interpolations are all branch-free simple expressions provably
            // ran; a DA:0 there is bun's false-negative (observed: V8 credits
            // some `${...}` lines of an executed sql template and zeroes
            // others in the same template). Lines with any non-trivial
            // interpolation (a call, a ternary, a nested template) keep the
            // normal DA requirement, so an unexecuted `${cond ? sql`A` :
            // sql`B`}` arm still fails.
            for (let mid = tmplOpen + 1; mid < closeLine; mid++) {
              if (isBranchFreeTemplateLine(src[mid - 1] ?? '')) {
                exempt.add(mid);
              }
            }
            exempt.add(closeLine);
            const next = (src[closeLine] ?? '').trim(); // line after the close
            if (/^return\b/.test(next)) exempt.add(closeLine + 1);
          }
          tmplOpen = null;
          tmplTagged = false;
          j++;
        } else {
          j++;
        }
        continue;
      }
      if (mode === 'block') {
        const end = line.indexOf('*/', j);
        if (end === -1) {
          j = line.length;
        } else {
          j = end + 2;
          mode = 'code';
        }
        continue;
      }
      // Normal code.
      const c = line[j];
      const two = line.slice(j, j + 2);
      if (two === '//') {
        j = line.length; // rest of line is a comment
      } else if (two === '/*') {
        mode = 'block';
        j += 2;
      } else if (c === '"' || c === "'") {
        j++; // skip the string literal
        while (j < line.length && line[j] !== c) {
          if (line[j] === '\\') j++;
          j++;
        }
        j++;
      } else if (c === '`') {
        const before = line.slice(0, j).trimEnd();
        tmplTagged = /[\w)\]>]$/.test(before); // tag = identifier / ) / ] / > before `
        tmplOpen = lineNo;
        j++;
      } else {
        j++;
      }
    }
  }

  // Rule 1b: a `return` on the line immediately after an EXECUTED `await`-call
  // expression-statement. bun's (V8) coverage sometimes records DA:0 for the
  // `return` that follows an `await foo(...)` statement even though the await ran
  // (verified: the await line shows dozens of hits, the very next return shows 0
  // with no branch between them). The await is an expression STATEMENT (its whole
  // line is `await ...;`, NOT a condition like `if (await ...)`), so synchronous
  // control flow provably reaches the return after it; a DA:0 there is bun's
  // false-negative. Fires ONLY when the await line itself is covered (so we can
  // prove it ran) and the next line is a plain `return` - a branch (`if`, `?:`,
  // `&&`) is never exempted, so real gaps still fail.
  const strip = (s: string): string =>
    s
      .replace(/\/\*.*?\*\//g, '')
      .replace(/\/\/.*$/, '')
      .trim();
  for (let i = 0; i < src.length - 1; i++) {
    const here = strip(src[i]);
    const next = strip(src[i + 1]);
    const awaitStmt =
      /^await\b.*\)\s*;?$/.test(here) && !/^await\b.*\?/.test(here);
    if (awaitStmt && (cov.get(i + 1) ?? 0) > 0 && /^return\b/.test(next)) {
      exempt.add(i + 2); // the return line (1-indexed) after the covered await
    }
  }

  // Rule 2: closing-structure-only lines (after stripping any trailing comment).
  for (let i = 0; i < src.length; i++) {
    const code = strip(src[i]);
    if (code !== '' && /^[)\]};,`]+$/.test(code)) exempt.add(i + 1);
  }

  return exempt;
}

/**
 * Parse a unified diff (as produced by `git diff -U0 -M`) into a map of
 * NEW-path -> set of added line numbers.
 *
 * Why whole-tree parsing exists (rename-awareness): the previous per-file
 * `git diff -- <newPath>` limited the diff to the new path only, so git could
 * never pair a `git mv`-ed file with its old path and reported EVERY line of
 * the renamed file as added - demanding full-file coverage for a mechanical
 * rename. Parsing ONE whole-tree `-M` diff keeps the rename pair together, so
 * a renamed file contributes only its genuinely edited lines. SAFETY: added
 * or edited lines inside a renamed file still appear as `+` lines in the `-M`
 * diff, so they are still gated; a deleted file (`+++ /dev/null`) contributes
 * nothing. Exported for direct unit testing (diff-coverage-check.test.ts).
 */
export function parseAddedLinesByFile(diff: string): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>();
  for (const [f, { added }] of parseDiffByFile(diff)) {
    out.set(f, new Set(added.keys()));
  }
  return out;
}

/** One hunk of a `-U0 -M` diff for one file: the added lines by NEW line
 * number with their text, and the whitespace-stripped text of its removed
 * lines, in order. Reflow detection is scoped to a hunk because a formatter
 * move (a re-indent, a re-wrap) always pairs its `-` and `+` lines inside the
 * same contiguous change; code that moved past an unchanged line (into another
 * hunk) does not pair, and stays gated. A move inside one hunk still pairs. */
export interface DiffHunk {
  added: Map<number, string>;
  removed: string[];
}

/** One file's side of the diff: every added line (by NEW line number, with
 * text), and the hunks they came from. */
export interface FileDiff {
  added: Map<number, string>;
  hunks: DiffHunk[];
}

/** A line's text with every whitespace character OUTSIDE string literals
 * removed: the identity a formatter cannot change. Whitespace inside quotes
 * (' " `) is kept, so `join(' ')` and `join('')` stay different lines. Two
 * lines (or a run of lines joined) with the same stripped text are the same
 * code, re-indented or re-wrapped. */
export function stripWhitespace(text: string): string {
  let out = '';
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      out += c;
      if (c === '\\' && i + 1 < text.length) {
        out += text[++i];
        continue;
      }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c;
      out += c;
      continue;
    }
    if (!/\s/.test(c)) out += c;
  }
  return out;
}

/**
 * Parse a unified diff (as produced by `git diff -U0 -M`) into a map of
 * NEW-path -> FileDiff. The rename-awareness note above applies: one
 * whole-tree `-M` diff keeps a renamed file's pair together. `-` lines are
 * kept (stripped, per hunk) so that `reflowedLines` can tell a formatter move
 * from a real edit; a deleted file (`+++ /dev/null`) contributes nothing.
 */
export function parseDiffByFile(diff: string): Map<string, FileDiff> {
  const out = new Map<string, FileDiff>();
  let cur: string | null = null; // repo-relative NEW path of the current file
  let hunk: DiffHunk | null = null;
  let newLine = 0;
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) {
      // `+++ b/<path>` (dst-prefix pinned by the caller) or `+++ /dev/null`.
      let target = l.slice(4).trim();
      if (target.startsWith('"') && target.endsWith('"')) {
        target = target.slice(1, -1); // git quotes unusual paths
      }
      cur = target === '/dev/null' ? null : target.replace(/^b\//, '');
      hunk = null;
      continue;
    }
    if (l.startsWith('--- ')) continue; // the old-path header, never a removed line
    const m = l.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (m) {
      newLine = parseInt(m[1], 10);
      if (cur) {
        const file = out.get(cur) ?? { added: new Map(), hunks: [] };
        hunk = { added: new Map(), removed: [] };
        file.hunks.push(hunk);
        out.set(cur, file);
      }
      continue;
    }
    if (!cur || !hunk) continue;
    // -U0 diffs carry no context lines, so ONLY `+` lines advance the counter
    // (mirrors the pre-rename-aware parser); headers/`-` lines never do.
    if (l.startsWith('+') && !l.startsWith('+++')) {
      hunk.added.set(newLine, l.slice(1));
      out.get(cur)!.added.set(newLine, l.slice(1));
      newLine++;
    } else if (l.startsWith('-')) {
      hunk.removed.push(stripWhitespace(l.slice(1)));
    }
  }
  return out;
}

/** A prettier re-wrap rarely spans more than a handful of lines; the window is
 * capped so the check stays linear and cannot stitch unrelated lines together. */
const REFLOW_MAX_RUN = 12;

/** Every join of 2..REFLOW_MAX_RUN consecutive entries of `parts`. */
function windowJoins(parts: string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i < parts.length; i++) {
    let joined = parts[i];
    for (
      let len = 2;
      len <= REFLOW_MAX_RUN && i + len - 1 < parts.length;
      len++
    ) {
      joined += parts[i + len - 1];
      if (joined !== '') out.add(joined);
    }
  }
  return out;
}

/**
 * Added lines a formatter MOVED rather than anyone wrote, decided per hunk by
 * whitespace-stripped text equality against that hunk's removed lines:
 *  - a re-indent: one added line whose stripped text is a removed line's;
 *  - a re-wrap: a run of consecutive added lines whose stripped texts, joined,
 *    are one removed line's (prettier breaking `<div a b />` over four lines
 *    once a wrapper pushed it past the print width);
 *  - the reverse, a collapse: one added line equal to the join of consecutive
 *    removed lines.
 * Such lines carry no new code and are dropped from the changed set, so a
 * provider wrapped around a subtree does not demand tests for every line it
 * re-indented. Scope is the hunk, so a statement deleted in one place and
 * re-added past an unchanged line (a moved body, an extracted helper) does not
 * pair and stays gated; a statement re-wrapped inside the same hunk (wrapped
 * in a new `if` or `try`) still pairs, which is the same shape as the wrapper
 * the rule exists for, and the new `if` line itself stays gated. Any edit
 * inside a line, whitespace inside a string literal included, breaks the
 * equality and keeps that line gated. Exported for direct unit testing
 * (diff-coverage-check.test.ts).
 */
export function reflowedLines(file: FileDiff): Set<number> {
  const out = new Set<number>();
  for (const hunk of file.hunks) {
    if (hunk.removed.length === 0 || hunk.added.size === 0) continue;
    const removedSet = new Set(hunk.removed.filter((r) => r !== ''));
    const removedJoins = windowJoins(hunk.removed);
    const nums = [...hunk.added.keys()].sort((a, b) => a - b);
    // Split into runs of consecutive line numbers.
    const runs: number[][] = [];
    for (const n of nums) {
      const last = runs[runs.length - 1];
      if (last && last[last.length - 1] === n - 1) last.push(n);
      else runs.push([n]);
    }
    for (const run of runs) {
      const stripped = run.map((n) => stripWhitespace(hunk.added.get(n) ?? ''));
      for (let i = 0; i < run.length; i++) {
        // Single-line re-indent, or a collapse of several removed lines.
        if (
          stripped[i] !== '' &&
          (removedSet.has(stripped[i]) || removedJoins.has(stripped[i]))
        ) {
          out.add(run[i]);
          continue;
        }
        // Re-wrap: the shortest window starting here that joins back into one
        // removed line. Start at 2 so a blank line can never match by itself.
        let joined = stripped[i];
        for (
          let len = 2;
          len <= REFLOW_MAX_RUN && i + len - 1 < run.length;
          len++
        ) {
          joined += stripped[i + len - 1];
          if (joined !== '' && removedSet.has(joined)) {
            for (let k = 0; k < len; k++) out.add(run[i + k]);
            i += len - 1;
            break;
          }
        }
      }
    }
  }
  return out;
}

/**
 * Classify whether a CHANGED source line is "declarative route-shell wiring": the
 * kind of code that lives in a top-level router/tabs container which eagerly imports
 * the whole feature stack (+ Ionic's router) and so is NEVER loaded by a Vitest unit
 * test - it is exercised by e2e instead. This is NOT bun mis-reporting coverage (that
 * is `coverageExemptLines`); it is a file with NO coverage record at all because no
 * unit test can import it without pulling the entire app.
 *
 * A line qualifies ONLY if it is provably non-logic:
 *  - a `lazy(...)` / `lazyWithRetry(...)` route-component declaration around a
 *    dynamic `import('...')` (one line or split),
 *  - a JSX route-registration element and its attributes / children / closers
 *    (`<Route>`, `<Redirect>`, `<Suspense>`, `path=`, `exact`, `from=`/`to=`,
 *    `component=`, `render={() => (`, a self-closing `<Page />`, `</Suspense>`, etc.),
 *  - a branch-free SERVER route registration on a Hono-style router - the opener
 *    `router.get(` / `.post(` / `.route(` etc., a bare string-literal path/prefix
 *    argument, and bare middleware/handler reference arguments (`requireAuth,`,
 *    `getXHandler,`, or a single guard call with only literal args like
 *    `requireBudgetAccess('edit'),`). The handler's LOGIC must live in an imported,
 *    independently coverage-gated function (an inline arrow handler does NOT
 *    qualify and stays gated); this only credits the registration's wiring,
 *    exercised at integration/e2e level - the server analog of `<Route .../>`,
 *  - an `import ... from '...'` / `export ... from '...'` statement,
 *  - a BARE delegation `const NAME = helper(args);` whose right-hand side is a single
 *    call expression with NO operators (so it cannot hide a computed/branching value).
 *    The delegated logic must live in the imported helper, which is independently
 *    coverage-gated; the shell's call site is integration-level, covered by e2e.
 *
 * Anything with real control flow or computation (an `if`, a `&&`/`||`/`?:`, an
 * arithmetic/comparison expression, a `useEffect`/handler body, a `setState`, a
 * `return` of a computed value) does NOT qualify, so such a file still fails the
 * no-coverage gate until it is tested or its logic is extracted to a tested helper.
 *
 * Exported for direct unit testing (diff-coverage-check.test.ts).
 */
export function isDeclarativeRouteShellLine(line: string): boolean {
  const t = line
    .replace(/\/\*.*?\*\//g, '')
    .replace(/\/\/.*$/, '')
    .trim();
  if (t === '') return true; // blank-after-comment

  // Pure structural closers / openers used by multi-line JSX + lazy() splits.
  if (/^[)\]}>;,`(]+$/.test(t)) return true;
  if (/^\/>$/.test(t)) return true; // self-closing JSX tag end:  />
  if (/^<\/[A-Za-z][\w.]*>$/.test(t)) return true; // </Suspense>, </Switch>

  // import / export ... from '...'  (module wiring, never an executable DA line).
  if (/^(import|export)\b.*\bfrom\b\s*['"][^'"]+['"];?$/.test(t)) return true;
  if (/^import\s+['"][^'"]+['"];?$/.test(t)) return true; // side-effect import

  // lazy(() => import('...')) route-component declaration, single line or split
  // open. `lazyWithRetry` is the retrying wrapper (core/utils/lazyWithRetry.ts)
  // and is the same declaration shape, so it delegates identically.
  if (/^const\s+\w+\s*=\s*lazy(WithRetry)?\(\s*$/.test(t)) return true;
  if (
    /^const\s+\w+\s*=\s*lazy(WithRetry)?\(\(\)\s*=>\s*import\([^)]*\)\s*\)?;?$/.test(
      t,
    )
  )
    return true;
  if (/^\(\)\s*=>\s*import\([^)]*\)\s*,?$/.test(t)) return true; // the split body line

  // JSX route-registration element lines (open tags, the standard attributes, the
  // render-prop opener, a self-closing page element, and the bare wrapper tags).
  // `PrivateRoute` / `PublicRoute` are this repo's own auth-guard wrappers around
  // `<Route>` (core/route-guards/); they are registered with the same branch-free
  // attributes, and their own logic lives in their own coverage-gated file.
  // A tag line carrying real logic is NOT a shell line: a ternary, a guard,
  // or an inline block body is code a test must reach (branch review A2).
  if (/\?|&&|\|\||=>\s*\{/.test(t)) return false;
  if (
    /^<(Route|PrivateRoute|PublicRoute|Redirect|Switch|Suspense|IonRouterOutlet|IonTabs)\b/.test(
      t,
    )
  )
    return true;
  if (
    /^(exact|path=|from=|to=|component=|fallback=|render=|key=|slot=)/.test(t)
  )
    return true;
  if (/^render=\{\(\)\s*=>\s*\(?$/.test(t)) return true;
  if (/^<[A-Z][\w.]*\s*\/>$/.test(t)) return true; // <RecipesPage />
  // A bare PascalCase opener with no attributes: `<AuthProvider>`,
  // `<IonReactRouter>`. Pure composition (a context provider or router wrapped
  // around a subtree) carries no logic of its own; an opener WITH attributes
  // (`<Foo value={x}>`) does not match and stays gated.
  if (/^<[A-Z][\w.]*>$/.test(t)) return true;

  // Branch-free SERVER route registration on a Hono-style router. The opener
  // `app.get(` / `router.post(` / `.route(` etc. - a method call on a router
  // identifier whose only same-line content is the call open (the path,
  // middleware and handler arguments appear on their OWN lines below). An inline
  // handler (`(c) =>` or a `{`-bodied function on the same line) does NOT match.
  if (
    /^[\w.]+\.(get|post|put|patch|delete|options|head|all|route|use|on)\(\s*$/.test(
      t,
    )
  )
    return true;
  // The registration's arguments, EACH on its own line and ending in a comma so
  // it is unambiguously a call argument (never a bare statement):
  //  - a string-literal path/prefix: `'/:id/assignable-members',`
  if (/^['"][^'"]*['"]\s*,$/.test(t)) return true;
  //  - a bare middleware/handler REFERENCE (an identifier, no parens, so it cannot
  //    be inline logic): `requireAuth,` / `getAssignableMembersHandler,`
  if (/^[A-Za-z_$][\w$]*\s*,$/.test(t)) return true;
  //  - a single guard call whose args are ONLY string/number/boolean literals (no
  //    identifiers, no operators, no inline handler): `requireBudgetAccess('edit'),`
  if (
    /^[\w.]+\((\s*(['"][^'"]*['"]|\d+(\.\d+)?|true|false)\s*,?)*\s*\)\s*,$/.test(
      t,
    )
  )
    return true;

  // Bare delegation to an extracted helper: `const x = callee(args);` where the
  // right-hand side is exactly ONE call expression - a dotted-identifier callee and
  // an argument list with no nested calls and no operators. The delegated logic
  // lives in the imported helper, which is independently coverage-gated; this only
  // credits the shell's call SITE. Anything with an operator (`a && b`, `x ? y : z`,
  // `n + 1`) or a nested call is NOT a bare delegation and stays gated.
  const delegation = t.match(/^const\s+\w+\s*=\s*([\w.]+)\(([^()]*)\);$/);
  if (delegation) {
    const args = delegation[2];
    if (!/[?&|+\-*/<>=!]/.test(args)) return true;
  }

  return false;
}

/**
 * Is this changed file a source file the gate requires coverage for?
 *
 * Workspace `src/` is the bulk of it. `scripts/testing/` is included because
 * those evaluation harnesses are plain modules the backend unit suite imports,
 * so they appear in its lcov exactly like backend source does - excluding them
 * meant a slice could rewrite a whole harness (the receipt golden runner, 543
 * lines) with this leg reporting green about it.
 *
 * Still OUT, deliberately: `scripts/dev/` (this gate's own tooling, which no
 * workspace test run loads - it is self-tested by its own test files, and
 * gating it here would mean "no coverage record" on every edit to it) and the
 * per-app `apps/<app>/scripts/` libraries. Both are blind spots; see the
 * operator guide.
 *
 * Exported for direct unit testing (diff-coverage-check.test.ts).
 */
export function isGatedSourceFile(f: string): boolean {
  return (
    (/^(apps\/[^/]+|packages\/[^/]+)\/src\/.*\.(ts|tsx)$/.test(f) ||
      /^scripts\/testing\/.*\.ts$/.test(f)) &&
    !/\.(test|spec)\.(ts|tsx)$/.test(f) &&
    !/__tests__\//.test(f) &&
    !/\.d\.ts$/.test(f) &&
    !/types\.generated\.ts$/.test(f)
  );
}

if (import.meta.main) {
  // ---- args ------------------------------------------------------------------
  const argv = process.argv.slice(2);
  let base = 'HEAD';
  const lcovEntries: { root: string; file: string }[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') {
      base = argv[++i] ?? 'HEAD';
      continue;
    }
    const eq = argv[i].indexOf('=');
    if (eq > 0)
      lcovEntries.push({
        root: argv[i].slice(0, eq),
        file: argv[i].slice(eq + 1),
      });
  }

  const repoRoot = sh('git rev-parse --show-toplevel').trim();
  const toRepoRel = (root: string, sf: string): string => {
    const abs = sf.startsWith('/') ? sf : resolve(repoRoot, root, sf);
    return abs.startsWith(repoRoot) ? abs.slice(repoRoot.length + 1) : sf;
  };

  // ---- 1. parse lcov -> Map<repoRelFile, Map<line, hits>> --------------------
  const cov = new Map<string, Map<number, number>>();
  for (const { root, file } of lcovEntries) {
    if (!existsSync(file)) {
      console.error(
        `⚠️  diff-coverage: lcov not found: ${file} (did coverage run for ${root}?)`,
      );
      continue;
    }
    let cur: string | null = null;
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (line.startsWith('SF:')) {
        cur = toRepoRel(root, line.slice(3).trim());
        if (!cov.has(cur)) cov.set(cur, new Map());
      } else if (line.startsWith('DA:') && cur) {
        const [ln, hits] = line.slice(3).split(',').map(Number);
        const m = cov.get(cur)!;
        m.set(ln, Math.max(m.get(ln) ?? 0, hits));
      } else if (line === 'end_of_record') {
        cur = null;
      }
    }
  }

  // ---- 2. which source files/lines are new or changed ------------------------
  const isSource = isGatedSourceFile;

  const changed = new Map<string, Set<number>>();

  // tracked: unstaged + staged added lines (-U0 = added lines only), parsed
  // from ONE whole-tree diff per source so `-M` rename detection can pair a
  // `git mv`-ed file with its old path (see parseAddedLinesByFile). Prefixes
  // are pinned so the parser never depends on local git prefix config.
  const DIFF_FLAGS = '-U0 -M --no-color --src-prefix=a/ --dst-prefix=b/';
  const reflowNote = new Map<string, number>();
  for (const diffText of [
    sh(`git diff ${DIFF_FLAGS} ${base}`),
    sh(`git diff ${DIFF_FLAGS} --cached`),
  ]) {
    for (const [f, fileDiff] of parseDiffByFile(diffText)) {
      if (!isSource(f)) continue;
      const { added } = fileDiff;
      // Formatter moves (re-indents, re-wraps) are not new code: see reflowedLines.
      const reflow = reflowedLines(fileDiff);
      if (reflow.size)
        reflowNote.set(f, (reflowNote.get(f) ?? 0) + reflow.size);
      const set = changed.get(f) ?? new Set<number>();
      for (const ln of added.keys()) if (!reflow.has(ln)) set.add(ln);
      if (set.size) changed.set(f, set);
    }
  }
  for (const [f, n] of reflowNote) {
    console.log(
      `   reflow: ${n} formatter-moved line(s) in ${f} carry no new code; not gated`,
    );
  }

  // untracked new files: every line is added
  for (const f of sh('git ls-files --others --exclude-standard')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)) {
    if (!isSource(f)) continue;
    const lines = readFileSync(join(repoRoot, f), 'utf8').split('\n').length;
    const set = new Set<number>();
    for (let i = 1; i <= lines; i++) set.add(i);
    changed.set(f, set);
  }

  // Keep only added lines that are actual CODE. Comments/blank lines never need a test,
  // and (since edits shift line numbers) must never be matched against coverage records.
  const isCodeLine = (t: string): boolean => {
    const s = t.trim();
    return (
      s !== '' &&
      !s.startsWith('//') &&
      !s.startsWith('/*') &&
      !s.startsWith('*') &&
      !s.startsWith('*/')
    );
  };
  for (const [f, lines] of [...changed]) {
    const p = join(repoRoot, f);
    if (!existsSync(p)) continue;
    const src = readFileSync(p, 'utf8').split('\n');
    for (const ln of [...lines])
      if (!isCodeLine(src[ln - 1] ?? '')) lines.delete(ln);
    if (lines.size === 0) changed.delete(f);
  }

  // ---- 3. flag uncovered new lines + untested new files ----------------------
  const uncovered = new Map<string, number[]>();
  const noData: string[] = [];
  for (const [f, lines] of changed) {
    const src0 = existsSync(join(repoRoot, f))
      ? readFileSync(join(repoRoot, f), 'utf8')
      : '';
    if (src0.includes('coverage-ignore-file')) continue;
    const m = cov.get(f);
    if (!m) {
      // No coverage record at all: no unit test loaded this file. That is a real gap
      // UNLESS every changed CODE line is declarative route-shell wiring (lazy-route
      // declarations + branch-free <Route> JSX + a bare delegation to a tested
      // helper) - a top-level router/tabs container can't be unit-loaded without the
      // whole app, so its wiring is verified by e2e. Any real-logic changed line
      // keeps the file failing here.
      const srcLines = src0.split('\n');
      const allWiring =
        lines.size > 0 &&
        [...lines].every((ln) =>
          isDeclarativeRouteShellLine(srcLines[ln - 1] ?? ''),
        );
      if (!allWiring) noData.push(f);
      continue;
    }
    // Drop bun's provable false-negatives (multi-line tagged-template continuations,
    // closing-structure lines) so genuinely-tested code is not false-failed.
    const exempt = coverageExemptLines(src0.split('\n'), m);
    for (const ln of lines) {
      if (m.get(ln) === 0 && !exempt.has(ln)) {
        if (!uncovered.has(f)) uncovered.set(f, []);
        uncovered.get(f)!.push(ln);
      }
    }
  }

  if (uncovered.size === 0 && noData.length === 0) {
    console.log(
      '✅ diff coverage: every new/changed line of source is exercised by a test',
    );
    process.exit(0);
  }
  if (noData.length) {
    console.log(
      '❌ diff coverage: changed source files with NO test coverage (no test loaded them):',
    );
    for (const f of noData) console.log(`     ${f}`);
  }
  if (uncovered.size) {
    console.log(
      '❌ diff coverage: new/changed executable lines not hit by any test:',
    );
    for (const [f, lns] of uncovered)
      console.log(`     ${f}: lines ${lns.sort((a, b) => a - b).join(', ')}`);
  }
  console.log(
    '   (add a test that exercises them, or mark a type-only file with a coverage-ignore-file comment)',
  );
  process.exit(1);
}
