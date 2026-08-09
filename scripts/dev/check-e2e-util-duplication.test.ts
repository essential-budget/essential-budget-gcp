/**
 * check-e2e-util-duplication.test.ts - proves the e2e helper-duplication gate
 * still catches what it claims to catch, and still stays quiet on the things
 * that are not duplication.
 *
 * verify.sh runs this before trusting a clean result: a detector that quietly
 * stops matching is worse than no detector, because it reads as green (same
 * reasoning as the SQL scanner and secret-scan self-tests).
 *
 * The last case is the live regression proof: the REAL e2e tree must be clean.
 * Re-adding a private `monthFirst` to the receipt-first journey spec (the
 * duplication this gate was written for) turns that case red.
 *
 * Runner: bun test (see the verify.sh self-test step).
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findDuplicatedUtilExports } from './check-e2e-util-duplication';

const CHECKER = join(import.meta.dir, 'check-e2e-util-duplication.ts');
const REAL_E2E = join(import.meta.dir, '../../e2e');

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'e2e-dup-'));
  mkdirSync(join(root, 'utils'), { recursive: true });
  mkdirSync(join(root, 'tests', 'user-flows'), { recursive: true });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** Write a file under the fake e2e root. */
function write(relPath: string, content: string): void {
  writeFileSync(join(root, relPath), content);
}

/** The shared util module every case below is measured against. */
function writeSharedUtil(): void {
  write(
    'utils/receipt-staging.ts',
    [
      "import { resolve } from 'path';",
      '',
      "export const WALMART_FIXTURE = resolve(__dirname, '../fixtures/a.jpg');",
      '',
      'export function monthFirst(offset: number): string {',
      '  const now = new Date();',
      '  return `${now.getFullYear()}-01-01` + offset;',
      '}',
      '',
      'export async function openReview(): Promise<void> {}',
      '',
      'export class RequestMonitor {}',
      '',
    ].join('\n'),
  );
}

describe('a spec re-declaring an e2e/utils export is flagged', () => {
  beforeEach(writeSharedUtil);

  test('a private copy of a shared function', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      [
        "import { test } from '@playwright/test';",
        '',
        'function monthFirst(offset: number): string {',
        '  return `2026-01-01` + offset;',
        '}',
        '',
        `test('x', async () => { monthFirst(-1); });`,
        '',
      ].join('\n'),
    );

    const hits = findDuplicatedUtilExports(root);

    expect(hits).toEqual([
      {
        file: join('tests', 'user-flows', 'journey.spec.ts'),
        line: 3,
        symbol: 'monthFirst',
        owner: join('utils', 'receipt-staging.ts'),
      },
    ]);
  });

  test('a private copy of a shared const (the fixture-path class)', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      [
        "import { resolve } from 'path';",
        "const WALMART_FIXTURE = resolve(__dirname, '../../fixtures/a.jpg');",
        '',
      ].join('\n'),
    );

    expect(findDuplicatedUtilExports(root)).toMatchObject([
      { symbol: 'WALMART_FIXTURE', line: 2 },
    ]);
  });

  test('an async function and a class count too', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      ['async function openReview() {}', 'class RequestMonitor {}', ''].join(
        '\n',
      ),
    );

    expect(findDuplicatedUtilExports(root).map((d) => d.symbol)).toEqual([
      'openReview',
      'RequestMonitor',
    ]);
  });

  test('a copy nested inside a test body, not only at top level', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      [
        "test('x', async () => {",
        '  const monthFirst = (o: number) => `2026-01-01` + o;',
        '});',
        '',
      ].join('\n'),
    );

    expect(findDuplicatedUtilExports(root)).toMatchObject([
      { symbol: 'monthFirst', line: 2 },
    ]);
  });

  test('one util re-declaring another util export', () => {
    write(
      'utils/other-helper.ts',
      ['function monthFirst(o: number) {', '  return o;', '}', ''].join('\n'),
    );

    expect(findDuplicatedUtilExports(root)).toMatchObject([
      { file: join('utils', 'other-helper.ts'), symbol: 'monthFirst' },
    ]);
  });
});

describe('what must NOT be flagged', () => {
  beforeEach(writeSharedUtil);

  test('importing the shared helper', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      [
        "import { monthFirst, WALMART_FIXTURE } from '../../utils/receipt-staging';",
        '',
        "test('x', async () => { monthFirst(-1); });",
        '',
      ].join('\n'),
    );

    expect(findDuplicatedUtilExports(root)).toEqual([]);
  });

  test('the owning util module itself', () => {
    expect(findDuplicatedUtilExports(root)).toEqual([]);
  });

  test('a declaration quoted inside a block comment', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      [
        '/*',
        ' * The anchor used to live here:',
        'function monthFirst(offset: number) { return offset; }',
        ' */',
        "import { monthFirst } from '../../utils/receipt-staging';",
        '',
      ].join('\n'),
    );

    expect(findDuplicatedUtilExports(root)).toEqual([]);
  });

  test('a declaration commented out with //', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      ['// const WALMART_FIXTURE = resolve(__dirname, "a.jpg");', ''].join(
        '\n',
      ),
    );

    expect(findDuplicatedUtilExports(root)).toEqual([]);
  });

  test('a distinct local name', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      ['const CAFE_FIXTURE = "b.jpg";', 'function monthDay() {}', ''].join(
        '\n',
      ),
    );

    expect(findDuplicatedUtilExports(root)).toEqual([]);
  });
});

describe('comment openers inside strings do not blind the scan', () => {
  beforeEach(writeSharedUtil);

  test('a URL in a string does not read as a line comment', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      [
        "const docsUrl = 'https://example.com//help';",
        'const monthFirst = (o: number) => o;',
        '',
      ].join('\n'),
    );

    // The `//` belongs to the URL, so line 1 is code and line 2 is still
    // scanned: the duplicate below it must still be found.
    expect(findDuplicatedUtilExports(root)).toMatchObject([
      { symbol: 'monthFirst', line: 2 },
    ]);
  });

  test('a glob in a string does not open a block comment', () => {
    write(
      'tests/user-flows/journey.spec.ts',
      [
        "const specs = 'e2e/**/*.spec.ts';",
        'const monthFirst = (o: number) => o;',
        '',
      ].join('\n'),
    );

    // Treating the glob's `/*` as a comment opener would swallow the rest of
    // the file and miss every duplicate after it.
    expect(findDuplicatedUtilExports(root)).toMatchObject([
      { symbol: 'monthFirst', line: 2 },
    ]);
  });
});

describe('CLI contract', () => {
  test('exit 1 and names the duplicate when one exists', () => {
    writeSharedUtil();
    write(
      'tests/user-flows/journey.spec.ts',
      ['function monthFirst(o: number) {', '  return o;', '}', ''].join('\n'),
    );

    const run = Bun.spawnSync(['bun', CHECKER, root]);

    expect(run.exitCode).toBe(1);
    const out = run.stdout.toString() + run.stderr.toString();
    expect(out).toContain('monthFirst');
    expect(out).toContain('journey.spec.ts');
  });

  test('exit 0 on a clean tree', () => {
    writeSharedUtil();
    write(
      'tests/user-flows/journey.spec.ts',
      ["import { monthFirst } from '../../utils/receipt-staging';", ''].join(
        '\n',
      ),
    );

    const run = Bun.spawnSync(['bun', CHECKER, root]);

    expect(run.exitCode).toBe(0);
  });
});

describe('the real e2e tree', () => {
  test('has no spec re-declaring an e2e/utils export', () => {
    expect(findDuplicatedUtilExports(REAL_E2E)).toEqual([]);
  });
});
