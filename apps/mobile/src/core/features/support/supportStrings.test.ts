/**
 * R6 (support modal A2, D52 / L6): every user-facing word lives in the
 * string table, and none of them promises a tier or a response time.
 *
 * Two checks. The word test walks the table (functions are called with a
 * sentinel, so a template is checked without the value it carries). The
 * source scan (Amendment A1 #7) reads every component source under
 * `features/support/` and fails on a JSX text literal or a `placeholder`,
 * `title`, `label`, `aria-label` or `alt` string attribute: those must come
 * from the table (or from `SUPPORT_CATEGORY_LABELS` in the shared package)
 * through an expression, never from a literal. The scanner is proven on an
 * inline sample first, so a scanner that stopped matching would fail here
 * rather than pass everything.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SUPPORT_CATEGORY_LABELS } from '@my-eb-app/shared/schemas/support';
import { SUPPORT_STRINGS } from './supportStrings';

/** The words that would make a tier or a response-time promise (R6). */
const FORBIDDEN_WORDS = ['premium', 'free', 'hour', 'day', 'within'];

const SENTINEL = 'X';

/** Every string the table can render, templates filled with the sentinel. */
function flatten(value: unknown, path: string): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]];
  if (typeof value === 'function') {
    return [
      [path, (value as (...args: string[]) => string)(SENTINEL, SENTINEL)],
    ];
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, child]) =>
      flatten(child, path ? `${path}.${key}` : key),
    );
  }
  throw new Error(`Unexpected entry at ${path}: ${typeof value}`);
}

const TABLE = flatten(SUPPORT_STRINGS, '');

describe('SUPPORT_STRINGS (R6)', () => {
  it('has entries, every one a non-empty string or a template', () => {
    expect(TABLE.length).toBeGreaterThan(20);
    for (const [path, text] of TABLE) {
      expect(text.trim(), path).not.toBe('');
    }
  });

  it.each(FORBIDDEN_WORDS)(
    'contains no entry with the word "%s" (case-insensitive)',
    (word) => {
      const offenders = TABLE.filter(([, text]) =>
        text.toLowerCase().includes(word),
      ).map(([path]) => path);
      expect(offenders).toEqual([]);
    },
  );

  it('carries the R5 disclosure line and the R6 reply promise verbatim', () => {
    expect(SUPPORT_STRINGS.modal.disclosure).toBe(
      "We'll include your app version, device, plan, and recent error reports so we can help faster.",
    );
    expect(SUPPORT_STRINGS.modal.replyExpectation).toBe(
      'We read every message and reply in the app and by email when we can.',
    );
  });

  it('shows no version or platform line: the values are sent, not displayed (R016)', () => {
    // Bug batch L12 removed the "App v{version}, {platform}" line; the
    // disclosure sentence above still tells the user they are included.
    expect('disclosureFacts' in SUPPORT_STRINGS.modal).toBe(false);
    const versionLike = TABLE.filter(([, text]) => /\bApp v/.test(text));
    expect(versionLike).toEqual([]);
  });

  it('names the reply field and the row chevron (R016)', () => {
    expect(SUPPORT_STRINGS.thread.replyLabel).toBe('Your reply');
    expect(SUPPORT_STRINGS.list.openTicket('The chart is blank')).toBe(
      'Open The chart is blank',
    );
  });

  it('names the four ticket statuses as the milestone words them (R9)', () => {
    expect(SUPPORT_STRINGS.status).toEqual({
      open: 'Open',
      pending: 'Waiting for you',
      solved: 'Solved',
      closed: 'Closed',
    });
  });

  it('carries the R10 and R13 lines verbatim', () => {
    expect(SUPPORT_STRINGS.thread.closedNotice).toBe(
      'This conversation is closed.',
    );
    expect(SUPPORT_STRINGS.thread.notFound).toBe(
      "We couldn't find that message.",
    );
    expect(SUPPORT_STRINGS.errors.attachmentInvalid).toBe(
      "This image can't be used. Try a JPEG, PNG or WebP under 1.5 MB.",
    );
    expect(SUPPORT_STRINGS.errors.uploadFailed).toBe(
      'Upload failed. Try again.',
    );
    expect(SUPPORT_STRINGS.errors.invalidInput).toBe(
      'Please check your message and try again.',
    );
    expect(SUPPORT_STRINGS.errors.rateLimited('2 minutes')).toBe(
      "You've sent a lot of messages. Try again in 2 minutes.",
    );
  });

  it('the shared category labels obey the same five-word rule', () => {
    for (const [category, label] of Object.entries(SUPPORT_CATEGORY_LABELS)) {
      for (const word of FORBIDDEN_WORDS) {
        expect(label.toLowerCase(), `${category}: ${word}`).not.toContain(word);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// The source scan (Amendment A1 #7)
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
  /\b(placeholder|title|label|aria-label|alt|successMessage|context)=(["'])(.*?)\2/g;

/** What the scanner ignores: it is never a user-facing literal. */
function isNoise(text: string): boolean {
  const t = text.trim();
  // A TypeScript generic or arrow (`=> {`, `Promise<void>`) is not JSX text.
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
  const lines = source.split('\n');
  let inBlockComment = false;
  lines.forEach((raw, index) => {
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

function listComponentSources(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return listComponentSources(full);
    if (!name.endsWith('.tsx') || name.endsWith('.test.tsx')) return [];
    return [full];
  });
}

// Vitest's jsdom transform rewrites import.meta.url, so resolve from the
// runner's cwd (apps/mobile, or the repo root in a workspace run).
const supportDir = [
  resolve(process.cwd(), 'src/core/features/support'),
  resolve(process.cwd(), 'apps/mobile/src/core/features/support'),
].find((dir) => existsSync(join(dir, 'supportStrings.ts')));

describe('features/support sources render only from the string table (Amendment A1 #7)', () => {
  it('the scanner flags a JSX text literal, a prose line and a string attribute', () => {
    const sample = [
      '/* a comment with Words in it is ignored */',
      '// so is this Line',
      'const x = () => {',
      '  return (',
      '    <IonLabel>Inline words</IonLabel>',
      '    <p>',
      '      A whole prose line.',
      '    </p>',
      '    <IonInput placeholder="Type here" />',
      '    <IonLabel>{SUPPORT_STRINGS.modal.title}</IonLabel>',
      '    <IonIcon icon={close} />',
      '  );',
      '};',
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
      '    rows.push(SUPPORT_STRINGS.list.retry)',
      '  }',
      '  return (',
      '    <IonItem>{SUPPORT_CATEGORY_LABELS[category]}</IonItem>',
      '    <IonNote>{formatDistanceToNow(date)}</IonNote>',
      '    <AppHeader featureName={SUPPORT_STRINGS.featureName} />',
      '  );',
      '};',
    ].join('\n');
    expect(findStrayLiterals(clean, 'clean.tsx')).toEqual([]);
  });

  it('finds the feature folder', () => {
    expect(supportDir).toBeDefined();
  });

  it('flags no literal in any component source under features/support', () => {
    const sources = listComponentSources(supportDir!);
    const stray = sources.flatMap((file) =>
      findStrayLiterals(readFileSync(file, 'utf8'), file),
    );
    expect(stray).toEqual([]);
  });
});
