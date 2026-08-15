/**
 * Parse-stub fixtures (receipt plan 1, 10.1). Two guards live here.
 *
 * 1. The memo must be keyed on E2E_PARSE_FIXTURES_PATH, so a fixtures file
 *    pinned by one suite cannot leak into the next (which broke
 *    receipt-capture when run after receipt-capture-pdf in one Bun process).
 *
 * 2. Every fixture must match the parse contract, and the COMMITTED e2e file
 *    must match it here, at unit speed. A fixtures file is JSON, so the
 *    compiler sees nothing, and the stub path hands the entry to the caller
 *    without the safeParse the live path runs on model output: when
 *    `taxabilityCode` became `isTaxable` (D-072) the e2e file kept the old key,
 *    every stored line got a NULL taxability, and nothing anywhere went red.
 */

import { describe, it, expect, afterAll } from 'bun:test';
import {
  writeFileSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  existsSync,
} from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { getStubParseResult, STUB_PARSE_DEFAULT } from '../receipt-parse.stub';
import {
  corroborateTaxability,
  normalizeReceiptParseOutput,
  reconcileReceiptTotals,
} from '../receipt-parse.schema';
import { isPrintedProductCode } from '@my-eb-app/shared';

const SHA = 'a'.repeat(64);

/** A JSON deep copy: the fixture file is JSON, and normalization repairs its
 * argument in place, so the contract check needs an untouched original. */
const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const dir = mkdtempSync(join(tmpdir(), 'stub-fixtures-'));

/** The file e2e/playwright.config.ts and CI point E2E_PARSE_FIXTURES_PATH at. */
const E2E_FIXTURES_PATH = resolve(
  import.meta.dir,
  '../../../../../e2e/fixtures/receipt-parse-fixtures.json',
);

function fixtureFile(name: string, contents: unknown): string {
  const path = join(dir, name);
  writeFileSync(path, JSON.stringify(contents));
  return path;
}

/** A contract-valid fixture that is recognisably this test's. */
function parseFixture(merchant: string): Record<string, unknown> {
  return { ...STUB_PARSE_DEFAULT, merchant };
}

/** The same fixture with one contract field dropped from its first line. */
function lineMissing(field: 'isTaxable' | 'upc'): Record<string, unknown> {
  const [first, ...rest] = STUB_PARSE_DEFAULT.lineItems;
  const drifted: Record<string, unknown> = { ...first };
  delete drifted[field];
  return { ...STUB_PARSE_DEFAULT, lineItems: [drifted, ...rest] };
}

const fileA = fixtureFile('a.json', { [SHA]: parseFixture('A Mart') });
const fileB = fixtureFile('b.json', { [SHA]: parseFixture('B Mart') });

const merchantOf = (r: unknown) => (r as { merchant?: string }).merchant;

afterAll(() => {
  delete process.env.E2E_PARSE_FIXTURES_PATH;
  rmSync(dir, { recursive: true, force: true });
});

describe('getStubParseResult fixtures cache (path-keyed)', () => {
  it('reloads when the fixtures path changes, never serving the stale file', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = fileA;
    expect(merchantOf(await getStubParseResult(SHA))).toBe('A Mart');

    // Path change must invalidate the memo (the bug returned 'A Mart' here).
    process.env.E2E_PARSE_FIXTURES_PATH = fileB;
    expect(merchantOf(await getStubParseResult(SHA))).toBe('B Mart');
  });

  it('falls back to the default fixture when the path is removed', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = fileA;
    expect(merchantOf(await getStubParseResult(SHA))).toBe('A Mart');

    // The exact capture-pdf -> capture scenario: the env var is cleared, so the
    // next read must drop the cached file and use the built-in default.
    delete process.env.E2E_PARSE_FIXTURES_PATH;
    expect(await getStubParseResult(SHA)).toEqual(STUB_PARSE_DEFAULT);
  });

  it('falls back to the default when the file is missing', async () => {
    // "No pinned fixtures" is a legitimate state: every sha still gets the
    // built-in default, so an absent file warns rather than failing the run.
    process.env.E2E_PARSE_FIXTURES_PATH = join(dir, 'not-written.json');
    expect(await getStubParseResult(SHA)).toEqual(STUB_PARSE_DEFAULT);
  });
});

describe('fixtures are held to the parse contract', () => {
  it('returns a valid fixture as validated parse output', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = fileA;
    const loaded = await getStubParseResult(SHA);
    expect(loaded).toEqual({ ...STUB_PARSE_DEFAULT, merchant: 'A Mart' });
  });

  it('fails loudly on the D-072 rot: a line carrying the OLD taxability key', async () => {
    const drifted = { ...lineMissing('isTaxable') };
    (drifted['lineItems'] as Array<Record<string, unknown>>)[0]![
      'taxabilityCode'
    ] = 'F';
    process.env.E2E_PARSE_FIXTURES_PATH = fixtureFile('drifted.json', {
      [SHA]: drifted,
    });

    // Naming the fixture AND the field is the whole point: the failure has to
    // point at the file that rotted, not at some downstream assertion.
    await expect(getStubParseResult(SHA)).rejects.toThrow(SHA);
    await expect(getStubParseResult(SHA)).rejects.toThrow(
      'lineItems.0.isTaxable',
    );
  });

  it('fails on a line missing the printed product code (S1)', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = fixtureFile('no-upc.json', {
      [SHA]: lineMissing('upc'),
    });
    await expect(getStubParseResult(SHA)).rejects.toThrow('lineItems.0.upc');
  });

  it('never serves the built-in default in place of a drifted fixture', async () => {
    // Dropping the entry instead of throwing would hand the spec the default
    // Walmart receipt in place of the one it pinned - the same silence, moved.
    process.env.E2E_PARSE_FIXTURES_PATH = fixtureFile('dropped.json', {
      [SHA]: lineMissing('isTaxable'),
    });
    await expect(getStubParseResult(SHA)).rejects.toThrow();
  });

  it('does not leave the previous file memoized when a load fails', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = fileA;
    expect(merchantOf(await getStubParseResult(SHA))).toBe('A Mart');

    process.env.E2E_PARSE_FIXTURES_PATH = fixtureFile('leak.json', {
      [SHA]: lineMissing('isTaxable'),
    });
    // Both calls must reject. If the failed load left 'A Mart' memoized under
    // the new path, the second one would quietly resolve to the wrong receipt.
    await expect(getStubParseResult(SHA)).rejects.toThrow();
    await expect(getStubParseResult(SHA)).rejects.toThrow();
  });

  it('accepts the failure sentinel, and rejects one with no message', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = fixtureFile('fail.json', {
      [SHA]: { fail: 'Simulated model failure' },
    });
    expect(await getStubParseResult(SHA)).toEqual({
      fail: 'Simulated model failure',
    });

    process.env.E2E_PARSE_FIXTURES_PATH = fixtureFile('empty-fail.json', {
      [SHA]: { fail: '' },
    });
    await expect(getStubParseResult(SHA)).rejects.toThrow('non-empty message');
  });

  it('rejects a fixtures file that is not keyed by sha', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = fixtureFile('array.json', [
      STUB_PARSE_DEFAULT,
    ]);
    await expect(getStubParseResult(SHA)).rejects.toThrow(
      'keyed by image sha256',
    );
  });
});

describe('the committed e2e fixtures file', () => {
  it('sits where playwright and CI point the stub', () => {
    expect(existsSync(E2E_FIXTURES_PATH)).toBe(true);
  });

  it('loads entry by entry through the real loader, contract-checked', async () => {
    process.env.E2E_PARSE_FIXTURES_PATH = E2E_FIXTURES_PATH;
    const shas = Object.keys(
      JSON.parse(readFileSync(E2E_FIXTURES_PATH, 'utf8')) as Record<
        string,
        unknown
      >,
    );
    expect(shas.length).toBeGreaterThan(0);

    let parses = 0;
    for (const sha of shas) {
      const loaded = await getStubParseResult(sha);
      if ('fail' in loaded) {
        expect(loaded.fail.length).toBeGreaterThan(0);
        continue;
      }
      parses += 1;

      // The money a spec asserts on: lines sum to the subtotal and the totals
      // reconcile, so the fixture is a receipt a real parse could produce.
      expect(reconcileReceiptTotals(loaded)).toBe(true);

      // Taxability the receipt's own tax arithmetic supports (D-072, E.1): the
      // marks the fixture's rawText prints must separate the lines it calls
      // taxed, and those lines must reproduce the tax it prints. This subsumes
      // "a receipt that printed tax has something taxed on it, and one that
      // printed none has nothing" - both are refusals the corroboration makes -
      // so a fixture that says F where the line prints N, or taxes nothing on a
      // receipt with tax, is not a receipt and cannot be pinned here.
      expect(
        corroborateTaxability({
          taxCents: loaded.taxCents,
          printedTaxBlocks: loaded.printedTaxBlocks ?? [],
          lineItems: loaded.lineItems,
        }).reasons,
      ).toEqual([]);

      // Nothing the live path would REPAIR may be pinned in a fixture. The
      // stub returns its entry without `normalizeReceiptParseOutput`, so a
      // fixture is the one parse shape that never passes through the repair
      // seam - and every rule that seam applies is a way for the file to drift
      // into a shape production cannot produce (the D-072 rot, one rule at a
      // time). Normalizing a copy must therefore change nothing: no code to
      // reduce or strip out of a name (D1), no taxability the printed line
      // contradicts (D-072), no category on a line with no name (D6/S5), and
      // no pack count the line does not support (D7/S6).
      expect(normalizeReceiptParseOutput(copyOf(loaded))).toEqual(loaded);

      // A code the write path would drop is not worth pinning (D1/S1): the
      // stored column would be NULL and the e2e run would prove nothing.
      for (const line of loaded.lineItems) {
        if (line.upc === null) continue;
        expect(
          isPrintedProductCode(line.upc, {
            totalCents: line.totalPriceCents,
            unitCents: line.unitPriceCents,
          }),
        ).toBe(true);
      }
    }
    expect(parses).toBeGreaterThan(0);
  });

  it('that no-repair contract can fail: a drifted fixture is caught', () => {
    // The committed file passing says nothing unless the check can go red, so
    // here is the shape it exists to catch: a pack count nothing on the line
    // supports (D7), which production withdraws and a fixture must not pin.
    const drifted = {
      ...STUB_PARSE_DEFAULT,
      lineItems: [
        {
          ...STUB_PARSE_DEFAULT.lineItems[0]!,
          rawText: 'GV PREM 6M 194346066780 8.97 X',
          upc: '194346066780',
          quantity: 6,
          unit: 'ct',
          unitPriceCents: null,
          totalPriceCents: 897,
        },
      ],
    };
    expect(normalizeReceiptParseOutput(copyOf(drifted))).not.toEqual(drifted);
  });
});
