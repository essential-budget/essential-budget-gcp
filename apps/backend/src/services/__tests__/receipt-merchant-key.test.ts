/**
 * The E8 byte-identity contract for merchant keys (receipt-based budgeting
 * v2, slice S3): `merchantRuleKey` is the ONE derivation of a receipt's
 * merchant identity, and BOTH facts producers (`fetchReportFacts`, which
 * feeds every report and the sync residue, and the shopping
 * `fetchEligibleFacts`) must emit exactly the key a rule-write hook stores.
 *
 * Beyond unit-pinning the helpers, this suite drives the LIVE row mappings
 * (a fake `sql` tag feeds crafted DB rows through the real services) and
 * asserts, per (normalized, raw) permutation, that the facts-side `merchant`
 * is byte-identical to the hook-side rule key. If anyone re-inlines or
 * tweaks the fallback on either side (e.g. lowercases the raw fallback in
 * the facts mapping), stored rules would silently stop covering their
 * merchants and repeat syncs would re-pay for answered questions - this
 * suite turns that silent drift into a red test.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { merchantRuleKey, merchantDisplayName } from '../receipt-merchant-key';
import { fetchReportFacts } from '../receipt-reports.service';
import { fetchEligibleFacts } from '../receipt-facts';

// --- unit pins --------------------------------------------------------------

describe('merchantRuleKey', () => {
  it('collapses normalized-then-raw and trims (the grouping/rule key)', () => {
    expect(merchantRuleKey(' costco ', 'Costco #1041')).toBe('costco');
    expect(merchantRuleKey(null, ' Costco #1041 ')).toBe('Costco #1041');
    expect(merchantRuleKey(null, null)).toBe('');
    expect(merchantRuleKey(undefined, undefined)).toBe('');
    expect(merchantRuleKey('', '  ')).toBe('');
  });
});

describe('merchantDisplayName', () => {
  it('prefers raw-then-normalized and trims; empty when neither exists', () => {
    expect(merchantDisplayName(' Costco #1041 ', 'costco')).toBe(
      'Costco #1041',
    );
    expect(merchantDisplayName(null, ' costco ')).toBe('costco');
    expect(merchantDisplayName(null, null)).toBe('');
    expect(merchantDisplayName('  ', '')).toBe('');
  });
});

// --- the live-mapping contract ----------------------------------------------

/** The (normalized, raw) permutations the collapse must answer. */
const PERMUTATIONS: Array<{
  label: string;
  normalized: string | null;
  raw: string | null;
  expectedKey: string;
}> = [
  {
    label: 'normalized present (padded), raw present',
    normalized: ' costco ',
    raw: 'Costco #1041',
    expectedKey: 'costco',
  },
  {
    label: 'normalized null, raw present (padded)',
    normalized: null,
    raw: ' Costco #1041 ',
    expectedKey: 'Costco #1041',
  },
  {
    label: 'normalized empty string wins over raw (?? is null-only)',
    normalized: '',
    raw: 'Costco #1041',
    expectedKey: '',
  },
  {
    label: 'both null (no merchant)',
    normalized: null,
    raw: null,
    expectedKey: '',
  },
];

/**
 * A fake postgres tag: dispatches on the query text and returns the crafted
 * rows, so the REAL row-mapping code in each service runs over them.
 * Interpolated `sql` fragments (the optional product filter) return an inert
 * marker.
 */
function fakeSql(tables: {
  receipts?: Array<Record<string, unknown>>;
  lines?: Array<Record<string, unknown>>;
  /** The budget's product-name memory, which the display-name re-derivation
   * reads alongside the facts (I.5). Empty here: this file pins the MERCHANT
   * key, and every fixture name below is therefore the stored one. */
  rememberedNames?: Array<Record<string, unknown>>;
}): postgres.Sql {
  const tag = (
    strings: TemplateStringsArray | string[],
    ..._values: unknown[]
  ): unknown => {
    const text = Array.isArray(strings) ? strings.join(' ') : String(strings);
    if (text.includes('FROM receipt_product_names')) {
      return Promise.resolve(tables.rememberedNames ?? []);
    }
    if (text.includes('FROM receipt_line_items')) {
      return Promise.resolve(tables.lines ?? []);
    }
    if (text.includes('FROM receipts')) {
      return Promise.resolve(tables.receipts ?? []);
    }
    return { fragment: text };
  };
  return tag as unknown as postgres.Sql;
}

function reportReceiptRow(
  id: string,
  normalized: string | null,
  raw: string | null,
): Record<string, unknown> {
  return {
    id,
    receipt_date: new Date('2026-07-01T12:00:00Z'),
    merchant_raw: raw,
    merchant_normalized: normalized,
    total_amount: '1234',
    currency: 'USD',
  };
}

function shoppingFactRow(
  id: string,
  normalized: string | null,
  raw: string | null,
): Record<string, unknown> {
  return {
    product_canonical: `prod-${id}`,
    name_normalized: 'Milk',
    merchant_normalized: normalized,
    merchant_raw: raw,
    receipt_date: new Date('2026-07-01T12:00:00Z'),
    unit_price: null,
    total_price: '500',
    quantity: null,
    unit: null,
    currency: 'USD',
    user_corrected: false,
    receipt_id: id,
  };
}

describe('E8 byte-identity: facts grouping keys equal the stored rule key', () => {
  it('fetchReportFacts derives merchant via merchantRuleKey for every permutation', async () => {
    const rows = PERMUTATIONS.map((p, i) =>
      reportReceiptRow(`r${i}`, p.normalized, p.raw),
    );
    const { receipts } = await fetchReportFacts(
      'user-1',
      'budget-1',
      fakeSql({ receipts: rows }),
    );
    expect(receipts).toHaveLength(PERMUTATIONS.length);
    PERMUTATIONS.forEach((p, i) => {
      // Pinned literal AND equivalence to the hook-side derivation.
      expect(receipts[i].merchant).toBe(p.expectedKey);
      expect(receipts[i].merchant).toBe(merchantRuleKey(p.normalized, p.raw));
    });
  });

  it('fetchReportFacts derives merchantDisplay via merchantDisplayName (raw-first, Unknown store fallback)', async () => {
    const { receipts } = await fetchReportFacts(
      'user-1',
      'budget-1',
      fakeSql({
        receipts: [
          reportReceiptRow('r0', 'costco', ' Costco #1041 '),
          reportReceiptRow('r1', 'costco', null),
          reportReceiptRow('r2', null, null),
        ],
      }),
    );
    expect(receipts.map((r) => r.merchantDisplay)).toEqual([
      'Costco #1041',
      'costco',
      'Unknown store',
    ]);
  });

  it('fetchEligibleFacts (shopping) derives merchant via merchantRuleKey for every permutation', async () => {
    const rows = PERMUTATIONS.map((p, i) =>
      shoppingFactRow(`r${i}`, p.normalized, p.raw),
    );
    const facts = await fetchEligibleFacts(
      'user-1',
      'budget-1',
      fakeSql({ lines: rows }),
    );
    expect(facts).toHaveLength(PERMUTATIONS.length);
    PERMUTATIONS.forEach((p, i) => {
      expect(facts[i].merchant).toBe(p.expectedKey);
      expect(facts[i].merchant).toBe(merchantRuleKey(p.normalized, p.raw));
    });
  });

  it('both facts producers agree with each other on every permutation', async () => {
    const { receipts } = await fetchReportFacts(
      'user-1',
      'budget-1',
      fakeSql({
        receipts: PERMUTATIONS.map((p, i) =>
          reportReceiptRow(`r${i}`, p.normalized, p.raw),
        ),
      }),
    );
    const shopping = await fetchEligibleFacts(
      'user-1',
      'budget-1',
      fakeSql({
        lines: PERMUTATIONS.map((p, i) =>
          shoppingFactRow(`r${i}`, p.normalized, p.raw),
        ),
      }),
    );
    PERMUTATIONS.forEach((_, i) => {
      expect(receipts[i].merchant).toBe(shopping[i].merchant);
    });
  });
});
