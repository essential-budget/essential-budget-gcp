// @vitest-environment node
/**
 * R11: every user-visible string in the support module comes from
 * `strings.ts`, and none of them promises a response time.
 *
 * Two checks, the A2 precedent
 * (`apps/mobile/src/core/features/support/supportStrings.test.ts`). The word
 * test walks the table. The source scan reads every `.tsx` under the module
 * and fails on a JSX text literal or on a string attribute that reaches the
 * screen; those must come through an expression, from this table or from
 * `SUPPORT_CATEGORY_LABELS` in `@my-eb-app/shared`. The scanner is proven on
 * an inline sample FIRST, so a scanner that stopped matching fails here
 * rather than passing everything, and (since D.1, with every screen built)
 * the file list it produced is asserted too: a scan that reads nothing, or
 * that stops walking into `[ticketId]/` and `macros/`, is not evidence.
 *
 * A SCAN IS THE WEAKER HALF OF R11 and never travelled alone: a word built
 * in a helper or spliced into a template carries no `>literal<` for a regex
 * to find. `strings.render.test.tsx` beside this file is the other half - it
 * renders all three screens with every entry of the table replaced by a
 * sentinel and fails on any other word - which is the pair the A2 modal has
 * (its Amendment A1 #7).
 *
 * The third check is the refusal mapper, which is the reason this table
 * exists at all: `NOT_ALLOWLISTED` and `NOT_STAFF` are both `403` and send
 * an operator to two different people for the fix.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUPPORT_CATEGORY_LABELS } from '@my-eb-app/shared/schemas/support';
import {
  REFUSAL_CODES,
  SUPPORT_STRINGS,
  refusalMessage,
  toRefusal,
} from './strings';

/** A promise the product has not made (parent plan L6). */
const FORBIDDEN_PATTERNS = [
  /\bhours?\b/i,
  /\bminutes?\b/i,
  /\bdays?\b/i,
  /\bwithin\b/i,
  /\bguarantee/i,
  /\bsoon\b/i,
];

/** Every leaf of the table, with the path that reaches it. */
function flatten(value: unknown, path: string): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]];
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) =>
      flatten(child, path ? `${path}.${key}` : key),
    );
  }
  throw new Error(`Unexpected entry at ${path}: ${typeof value}`);
}

const TABLE = flatten(SUPPORT_STRINGS, '');

describe('SUPPORT_STRINGS (R11)', () => {
  it('has entries, every one a non-empty string', () => {
    expect(TABLE.length).toBeGreaterThan(20);
    for (const [path, text] of TABLE) {
      expect(text.trim(), path).not.toBe('');
    }
  });

  it.each(FORBIDDEN_PATTERNS.map((pattern) => [pattern.source, pattern]))(
    'promises no response time (%s)',
    (_label, pattern) => {
      const offenders = TABLE.filter(([, text]) =>
        (pattern as RegExp).test(text),
      ).map(([path]) => path);
      expect(offenders).toEqual([]);
    },
  );

  it('the shared category labels the module reuses obey the same rule', () => {
    for (const [category, label] of Object.entries(SUPPORT_CATEGORY_LABELS)) {
      for (const pattern of FORBIDDEN_PATTERNS) {
        expect(pattern.test(label), `${category}: ${pattern.source}`).toBe(
          false,
        );
      }
    }
  });
});

describe('the refusal mapper keys on the code first (decision 9)', () => {
  it('names every code the module knows, each with its own words', () => {
    const texts = REFUSAL_CODES.map((code) => refusalMessage(code, 500));
    expect(texts).toHaveLength(REFUSAL_CODES.length);
    expect(new Set(texts).size).toBe(REFUSAL_CODES.length);
  });

  it('tells the two 403s apart, which a status-only mapper cannot', () => {
    const allowlist = refusalMessage('NOT_ALLOWLISTED', 403);
    const staff = refusalMessage('NOT_STAFF', 403);
    expect(allowlist).not.toBe(staff);
    expect(allowlist).toContain('allowlist');
    expect(staff).toContain('staff');
  });

  it('tells the two 401s apart, the session from the admin key', () => {
    expect(refusalMessage('NO_SESSION', 401)).not.toBe(
      refusalMessage('ADMIN_KEY_REQUIRED', 401),
    );
    expect(refusalMessage('NO_SESSION', 401)).toContain('session');
    expect(refusalMessage('ADMIN_KEY_REQUIRED', 401)).toContain('admin key');
  });

  it('falls back to the status when the code is missing or unknown', () => {
    expect(refusalMessage(null, 401)).toBe(
      SUPPORT_STRINGS.status.unauthenticated,
    );
    expect(refusalMessage('WHO_KNOWS', 403)).toBe(
      SUPPORT_STRINGS.status.forbidden,
    );
    expect(refusalMessage(null, 404)).toBe(SUPPORT_STRINGS.status.notFound);
    expect(refusalMessage(null, 429)).toBe(SUPPORT_STRINGS.status.invalid);
    expect(refusalMessage(null, 502)).toBe(SUPPORT_STRINGS.status.server);
    expect(refusalMessage(null, 0)).toBe(SUPPORT_STRINGS.refusal.unknown);
  });

  it('builds the refusal a component renders', () => {
    expect(toRefusal('NOT_STAFF', 403)).toEqual({
      status: 403,
      code: 'NOT_STAFF',
      message: SUPPORT_STRINGS.refusal.NOT_STAFF,
    });
    expect(toRefusal(null, 500)).toEqual({
      status: 500,
      code: null,
      message: SUPPORT_STRINGS.status.server,
    });
  });
});

// ---------------------------------------------------------------------------
// The source scan
// ---------------------------------------------------------------------------

/** A JSX text run with letters between two tags on one line: `>Words<`. */
const INLINE_TEXT = />\s*([^<>{}\n]*[A-Za-z]{2,}[^<>{}\n]*?)\s*</g;

/**
 * A whole line that is prose between tags (multi-line JSX children): starts
 * with a capital, ends with a letter or sentence punctuation, and carries no
 * bracket, so `return (`, `Promise.resolve(x)` and `} else {` never match.
 */
const PROSE_LINE = /^[A-Z][A-Za-z0-9 ,.'"!?&-]*[A-Za-z.?!'"]$/;

/** A string literal on an attribute that reaches the screen. */
const STRING_ATTRIBUTE =
  /\b(placeholder|title|label|aria-label|alt)=(["'])(.*?)\2/g;

/** What the scanner ignores: it is never a user-facing literal. */
function isNoise(text: string): boolean {
  const t = text.trim();
  if (/^(=>|=)/.test(t)) return false;
  return t === '' || /^[^A-Za-z]*$/.test(t);
}

export interface StrayLiteral {
  file: string;
  line: number;
  text: string;
}

/** Every user-facing literal in `source`, with its 1-based line. */
export function findStrayLiterals(
  source: string,
  file: string,
): StrayLiteral[] {
  const found: StrayLiteral[] = [];
  let inBlockComment = false;
  source.split('\n').forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (inBlockComment) {
      if (trimmed.includes('*/')) inBlockComment = false;
      return;
    }
    if (trimmed.startsWith('/*')) {
      if (!trimmed.includes('*/')) inBlockComment = true;
      return;
    }
    if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;

    for (const match of raw.matchAll(INLINE_TEXT)) {
      if (!isNoise(match[1])) found.push({ file, line, text: match[1] });
    }
    if (PROSE_LINE.test(trimmed) && !isNoise(trimmed)) {
      found.push({ file, line, text: trimmed });
    }
    for (const match of raw.matchAll(STRING_ATTRIBUTE)) {
      found.push({ file, line, text: `${match[1]}="${match[3]}"` });
    }
  });
  return found;
}

/** Every `.tsx` under `dir` that ships (a test file is not a component). */
function listComponentSources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listComponentSources(full);
    if (!name.endsWith('.tsx') || name.endsWith('.test.tsx')) return [];
    return [full];
  });
}

// Vitest runs from apps/admin, but a workspace run starts at the repo root.
const moduleDir = [
  resolve(process.cwd(), 'src/app/(app)/support'),
  resolve(process.cwd(), 'apps/admin/src/app/(app)/support'),
].find((dir) => existsSync(join(dir, 'strings.ts')));

describe('the support module renders only from the string table (R11)', () => {
  it('the scanner flags a JSX text literal, a prose line and a string attribute', () => {
    const sample = [
      '/* a comment with Words in it is ignored */',
      '// so is this Line',
      'export function Queue() {',
      '  return (',
      '    <span>Inline words</span>',
      '    <p>',
      '      A whole prose line.',
      '    </p>',
      '    <Input placeholder="Type here" />',
      '    <span>{SUPPORT_STRINGS.module.title}</span>',
      '  );',
      '}',
    ].join('\n');
    const found = findStrayLiterals(sample, 'sample.tsx');
    expect(found.map((f) => f.text)).toEqual([
      'Inline words',
      'A whole prose line.',
      'placeholder="Type here"',
    ]);
    expect(found.map((f) => f.line)).toEqual([5, 7, 9]);
  });

  it('the scanner ignores expressions, self-closing tags and generics', () => {
    const clean = [
      'const load = async (): Promise<void> => {',
      '  const rows: Array<string> = [];',
      '  if (rows.length > 0) {',
      '    Promise.resolve(rows)',
      '  } else {',
      '    rows.push(SUPPORT_STRINGS.state.retry)',
      '  }',
      '  return (',
      '    <td>{SUPPORT_CATEGORY_LABELS[category]}</td>',
      '    <Badge>{SUPPORT_STRINGS.state.empty}</Badge>',
      '    <Button aria-label={SUPPORT_STRINGS.state.retry} />',
      '  );',
      '};',
    ].join('\n');
    expect(findStrayLiterals(clean, 'clean.tsx')).toEqual([]);
  });

  it('finds the module folder', () => {
    expect(moduleDir).toBeDefined();
  });

  it('reads every screen in the module, its subdirectories included', () => {
    const scanned = listComponentSources(moduleDir!).map((file) =>
      relative(moduleDir!, file),
    );
    // The three screens, each in its own directory: a scan that stopped
    // recursing would still pass the assertion below while reading nothing
    // but the queue.
    expect(scanned).toContain('support-queue.tsx');
    expect(scanned).toContain(join('[ticketId]', 'support-thread.tsx'));
    expect(scanned).toContain(join('macros', 'macro-manager.tsx'));
    // Plus the pages and the pieces they mount. The module has twelve
    // components; the bound is a floor, not a pin, so adding one is not a
    // failure and deleting the lot is.
    expect(scanned.length).toBeGreaterThanOrEqual(12);
    // A test file is not a component, and this file's own samples would fail
    // the scan below if it were.
    expect(scanned.filter((file) => file.includes('.test.'))).toEqual([]);
  });

  it('flags no literal in any component source under the support module', () => {
    const stray = listComponentSources(moduleDir!).flatMap((file) =>
      findStrayLiterals(readFileSync(file, 'utf8'), file),
    );
    expect(stray).toEqual([]);
  });
});
