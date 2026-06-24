/**
 * Deterministic parse stub for e2e and integration tests
 * (receipt plan 1, section 10.1: the vision call is stubbed behind an env
 * flag, returning fixture JSON keyed by image hash, so tests are
 * deterministic and AI-free).
 *
 * Enable with E2E_STUB_PARSE=1. Fixtures are keyed by the upload's
 * image_sha256; unknown hashes get the confident default fixture (the
 * zero-touch auto-file path). An optional JSON file at
 * E2E_PARSE_FIXTURES_PATH merges additional sha-keyed fixtures, letting
 * e2e specs pin specific images to specific outcomes (e.g. the
 * low-confidence review path) without code changes.
 */

import type { ReceiptParseResult } from './receipt-parse.schema';

export function isParseStubEnabled(): boolean {
  return process.env.E2E_STUB_PARSE === '1';
}

/** Confident, fully reconciled grocery receipt: 348 + 134 + 899 = 1381
 * subtotal, + 112 tax = 1493 total. Auto-files. */
export const STUB_PARSE_DEFAULT: ReceiptParseResult = {
  merchant: 'Walmart',
  storeAddressRaw: '1234 Main St, Denver, CO 80202',
  storeCity: 'Denver',
  storeState: 'CO',
  storePostal: '80202',
  storeCountry: 'US',
  receiptDate: '2026-06-08',
  subtotalCents: 1381,
  taxCents: 112,
  tipCents: null,
  totalCents: 1493,
  currency: 'USD',
  confidence: 0.96,
  lineItems: [
    {
      lineNo: 1,
      rawText: 'GV 2% MLK GAL',
      name: 'Great Value 2% Milk',
      brand: 'Great Value',
      canonicalProduct: 'milk',
      quantity: 1,
      unit: 'gal',
      unitPriceCents: 348,
      totalPriceCents: 348,
      isDiscount: false,
      taxabilityCode: 'F',
      categoryHint: 'Groceries',
    },
    {
      lineNo: 2,
      rawText: 'BANANAS',
      name: 'Bananas',
      brand: null,
      canonicalProduct: 'bananas',
      quantity: null,
      unit: null,
      unitPriceCents: null,
      totalPriceCents: 134,
      isDiscount: false,
      taxabilityCode: 'F',
      categoryHint: 'Groceries',
    },
    {
      lineNo: 3,
      rawText: 'HP PRINTER PAPER',
      name: 'HP Printer Paper',
      brand: 'HP',
      canonicalProduct: 'printer paper',
      quantity: 1,
      unit: 'ea',
      unitPriceCents: 899,
      totalPriceCents: 899,
      isDiscount: false,
      taxabilityCode: 'T',
      categoryHint: 'Office supplies',
    },
  ],
};

/** Low-confidence fixture: lands in the review queue (exception path). */
export const STUB_PARSE_LOW_CONFIDENCE: ReceiptParseResult = {
  ...STUB_PARSE_DEFAULT,
  merchant: 'Faded Thermal Mart',
  confidence: 0.42,
};

/**
 * Sentinel sha prefixes for spec-controlled outcomes without a fixtures
 * file: e2e seeds can name fixture files so their sha is unknown, but
 * integration tests can also call with crafted hashes.
 */
/**
 * A fixture entry is either a parse result or a failure sentinel
 * ({ fail: "message" }), letting e2e specs drive the F-state path
 * (failed badge, retry, quota release) without a real model error.
 */
export type StubFixture = ReceiptParseResult | { fail: string };

let fileFixtures: Record<string, StubFixture> | null = null;
let loadedFixturesPath: string | undefined;

async function loadFileFixtures(): Promise<Record<string, StubFixture>> {
  const path = process.env.E2E_PARSE_FIXTURES_PATH;
  // Memo keyed on the path: re-read when it changes or is removed, so a
  // fixtures file pinned by one test suite cannot leak into the next in the
  // same process (integration files share one runtime). Within a single run
  // the path is stable, so this still reads the file exactly once.
  if (fileFixtures !== null && loadedFixturesPath === path) return fileFixtures;
  loadedFixturesPath = path;
  if (!path) {
    fileFixtures = {};
    return fileFixtures;
  }
  try {
    const { readFile } = await import('fs/promises');
    fileFixtures = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    console.warn(
      '[Receipt Parse Stub] Could not load fixtures file, using defaults:',
      error instanceof Error ? error.message : error,
    );
    fileFixtures = {};
  }
  return fileFixtures!;
}

export async function getStubParseResult(
  imageSha256: string | null,
): Promise<StubFixture> {
  const fixtures = await loadFileFixtures();
  if (imageSha256 && fixtures[imageSha256]) {
    return fixtures[imageSha256];
  }
  return STUB_PARSE_DEFAULT;
}
