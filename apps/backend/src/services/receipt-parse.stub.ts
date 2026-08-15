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
 *
 * Every loaded fixture is validated against the SAME contract the live path
 * validates model output with (`receiptParseResultSchema`) - see
 * `parseFixtureEntry` for why that check is not optional.
 */

import {
  receiptParseResultSchema,
  type ReceiptParseResult,
} from './receipt-parse.schema';

export function isParseStubEnabled(): boolean {
  return process.env.E2E_STUB_PARSE === '1';
}

/** Confident, fully reconciled grocery receipt: 348 + 134 + 899 = 1381
 * subtotal, + 112 tax = 1493 total. Auto-files.
 *
 * The printed product codes (D1) cover the three real shapes: a 12-digit
 * UPC-A, a 4-digit produce PLU (4011 is the standard bananas code), and a line
 * whose code is not printed. The 12-digit codes are synthetic, not scanned from
 * any real package. */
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
  // The one tax line this synthetic receipt prints: an amount, with neither a
  // base nor a rate beside it, which is the commonest shape on real paper.
  printedTaxBlocks: [{ baseCents: null, ratePercent: null, taxCents: 112 }],
  tipCents: null,
  totalCents: 1493,
  currency: 'USD',
  confidence: 0.96,
  lineItems: [
    {
      lineNo: 1,
      rawText: 'GV 2% MLK GAL 007874200011',
      upc: '007874200011',
      name: 'Great Value 2% Milk',
      brand: 'Great Value',
      canonicalProduct: 'milk',
      quantity: 1,
      unit: 'gal',
      unitPriceCents: 348,
      totalPriceCents: 348,
      isDiscount: false,
      isTaxable: false,
      categoryHint: 'Groceries',
    },
    {
      lineNo: 2,
      rawText: 'BANANAS 4011',
      upc: '4011',
      name: 'Bananas',
      brand: null,
      canonicalProduct: 'bananas',
      quantity: null,
      unit: null,
      unitPriceCents: null,
      totalPriceCents: 134,
      isDiscount: false,
      isTaxable: false,
      categoryHint: 'Groceries',
    },
    {
      lineNo: 3,
      rawText: 'HP PRINTER PAPER',
      upc: null,
      name: 'HP Printer Paper',
      brand: 'HP',
      canonicalProduct: 'printer paper',
      quantity: 1,
      unit: 'ea',
      unitPriceCents: 899,
      totalPriceCents: 899,
      isDiscount: false,
      isTaxable: true,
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

/**
 * One fixture entry, held to the parse contract.
 *
 * A fixtures file is the untyped sibling of `STUB_PARSE_DEFAULT`: it stands in
 * for a parse result that has already been validated, so it must satisfy the
 * same schema. Nothing else can catch it drifting - the file is JSON, so the
 * compiler sees nothing, and the stub path returns the entry straight to the
 * caller without the `safeParse` the live path runs on model output. That gap
 * is not hypothetical: when `taxabilityCode` became `isTaxable` (D-072) the
 * file kept the old key, every e2e line was stored with a NULL taxability, and
 * the whole gate stayed green over a parse shape production can never produce.
 *
 * Validated with `receiptParseResultSchema` itself, never a copy, so a fixture
 * can only be as stale as the contract it is checked against. A drifted entry
 * THROWS rather than being dropped: dropping it would serve the spec the
 * default Walmart fixture instead of the receipt it pinned, which is the same
 * silence in a new place.
 */
function parseFixtureEntry(
  path: string,
  sha: string,
  entry: unknown,
): StubFixture {
  const fail =
    entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      ? (entry as Record<string, unknown>)['fail']
      : undefined;
  if (fail !== undefined) {
    if (typeof fail === 'string' && fail.length > 0) return { fail };
    throw new Error(
      `[Receipt Parse Stub] ${path} fixture "${sha}": "fail" must be a non-empty message`,
    );
  }
  const parsed = receiptParseResultSchema.safeParse(entry);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const where = issue?.path.join('.') || '(root)';
    throw new Error(
      `[Receipt Parse Stub] ${path} fixture "${sha}" does not match the parse ` +
        `contract at ${where}: ${issue?.message ?? 'unknown issue'}`,
    );
  }
  return parsed.data;
}

async function loadFileFixtures(): Promise<Record<string, StubFixture>> {
  const path = process.env.E2E_PARSE_FIXTURES_PATH;
  // Memo keyed on the path: re-read when it changes or is removed, so a
  // fixtures file pinned by one test suite cannot leak into the next in the
  // same process (integration files share one runtime). Within a single run
  // the path is stable, so this still reads the file exactly once.
  if (fileFixtures !== null && loadedFixturesPath === path) return fileFixtures;
  // Drop the memo BEFORE reading: a load that throws below must not leave the
  // previous file's fixtures memoized under the new path, which would serve one
  // suite's receipts to the next - the very leak this path-keyed memo exists to
  // prevent. Cleared, the next call re-reads and fails the same way.
  fileFixtures = null;
  loadedFixturesPath = path;
  if (!path) {
    fileFixtures = {};
    return fileFixtures;
  }
  // A missing or unreadable file means "no pinned fixtures" (the built-in
  // default still serves every sha), so it warns. Content that does not match
  // the contract is a different thing entirely - see parseFixtureEntry - and
  // must not be swallowed here.
  let raw: unknown;
  try {
    const { readFile } = await import('fs/promises');
    raw = JSON.parse(await readFile(path, 'utf8'));
  } catch (error) {
    console.warn(
      '[Receipt Parse Stub] Could not load fixtures file, using defaults:',
      error instanceof Error ? error.message : error,
    );
    fileFixtures = {};
    return fileFixtures;
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(
      `[Receipt Parse Stub] ${path} must be a JSON object keyed by image sha256`,
    );
  }
  fileFixtures = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).map(([sha, entry]) => [
      sha,
      parseFixtureEntry(path, sha, entry),
    ]),
  );
  return fileFixtures;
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
