/**
 * Unit tests: the budget's own product names, indexed across the MANY merchants
 * a report spans (receipt identity layer I.5, decisions I1/I5/I7/I9).
 *
 * The per-scan read resolves one receipt and scopes its label arm to that
 * receipt's merchant in SQL. A report has no single merchant, so the memory is
 * indexed BY merchant here and the label half of the key stays structural rather
 * than becoming a comparison every caller has to remember. The resolution itself
 * is the memory module's, so these tests pin the INDEX and the scope; precedence
 * is pinned once, next to the resolver.
 */

import { describe, it, expect } from 'bun:test';
import {
  displayNameResolver,
  fetchRememberedNamesByMerchant,
  indexRememberedNamesByMerchant,
  rememberedNamesAt,
  NO_REMEMBERED_NAMES_BY_MERCHANT,
} from '../receipt-display-names';
import type { RememberedNameRow } from '../receipt-name-memory';

const SABRA = '040822346130';
const SABRA_RAW = 'SBR 8OZ PN 040822346130 F 2.97 N';
const SABRA_LABEL = 'SBR 8OZ PN 040822346130 F';
const BEANS_RAW = 'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F';
const BEANS_LABEL = 'GW ORG LS BLK BNS';
const PUBLIX = 'PUBLIX';
const WALMART = 'WALMART';
const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';

const codeRow = (upc: string, name: string): RememberedNameRow => ({
  upc,
  merchant: null,
  abbreviation: null,
  name,
});
const labelRow = (
  merchant: string,
  abbreviation: string,
  name: string,
): RememberedNameRow => ({ upc: null, merchant, abbreviation, name });

describe('indexRememberedNamesByMerchant (I.5)', () => {
  it('files a code row budget-wide and a label row under its merchant', () => {
    const index = indexRememberedNamesByMerchant([
      codeRow(SABRA, 'Sabra Roasted Pine Nut Hummus'),
      labelRow(PUBLIX, BEANS_LABEL, 'Greenwise Organic Black Beans'),
    ]);
    expect(index.byCode.get(SABRA)).toBe('Sabra Roasted Pine Nut Hummus');
    expect(index.byMerchant.get(PUBLIX)?.get(BEANS_LABEL)).toBe(
      'Greenwise Organic Black Beans',
    );
    // The label is NOT filed budget-wide: it means something only at Publix.
    expect(index.byMerchant.get(WALMART)).toBeUndefined();
  });

  it('files BOTH keys of a two-key row, and the label only at its merchant', () => {
    const index = indexRememberedNamesByMerchant([
      {
        upc: SABRA,
        merchant: PUBLIX,
        abbreviation: SABRA_LABEL,
        name: 'Sabra Roasted Pine Nut Hummus',
      },
    ]);
    expect(index.byCode.get(SABRA)).toBe('Sabra Roasted Pine Nut Hummus');
    expect(index.byMerchant.get(PUBLIX)?.get(SABRA_LABEL)).toBe(
      'Sabra Roasted Pine Nut Hummus',
    );
    expect(index.byMerchant.get(WALMART)).toBeUndefined();
  });

  it('keeps two merchants that print the same label apart (I7)', () => {
    const index = indexRememberedNamesByMerchant([
      labelRow(PUBLIX, BEANS_LABEL, 'Greenwise Organic Black Beans'),
      labelRow(WALMART, BEANS_LABEL, 'Great Value Black Beans'),
    ]);
    expect(index.byMerchant.get(PUBLIX)?.get(BEANS_LABEL)).toBe(
      'Greenwise Organic Black Beans',
    );
    expect(index.byMerchant.get(WALMART)?.get(BEANS_LABEL)).toBe(
      'Great Value Black Beans',
    );
  });

  it('files nothing for half a label key', () => {
    // A label with no merchant can look nothing up (I5), and the schema's
    // CHECK keeps such a row from existing; the index does not depend on that.
    const index = indexRememberedNamesByMerchant([
      { upc: null, merchant: null, abbreviation: BEANS_LABEL, name: 'Beans' },
    ]);
    expect(index.byMerchant.size).toBe(0);
    expect(index.byCode.size).toBe(0);
  });
});

describe('rememberedNamesAt (I.5)', () => {
  const index = indexRememberedNamesByMerchant([
    codeRow(SABRA, 'Sabra Roasted Pine Nut Hummus'),
    labelRow(PUBLIX, BEANS_LABEL, 'Greenwise Organic Black Beans'),
  ]);

  it("gives one merchant's labels, and every code", () => {
    const atPublix = rememberedNamesAt(index, PUBLIX);
    expect(atPublix.byLabel.get(BEANS_LABEL)).toBe(
      'Greenwise Organic Black Beans',
    );
    // The code arm is deliberately unscoped: a printed code names the same
    // product at every store, which is what makes it the stronger key (I1).
    expect(atPublix.byCode.get(SABRA)).toBe('Sabra Roasted Pine Nut Hummus');
  });

  it("withholds another merchant's labels while keeping the codes (I7)", () => {
    const atWalmart = rememberedNamesAt(index, WALMART);
    expect(atWalmart.byLabel.size).toBe(0);
    expect(atWalmart.byCode.get(SABRA)).toBe('Sabra Roasted Pine Nut Hummus');
  });

  it('gives NO label arm to a receipt whose merchant did not parse (I5)', () => {
    const unknown = rememberedNamesAt(index, null);
    expect(unknown.byLabel.size).toBe(0);
    // Its coded lines still resolve: a code needs no merchant.
    expect(unknown.byCode.get(SABRA)).toBe('Sabra Roasted Pine Nut Hummus');
  });
});

describe('displayNameResolver (I.5)', () => {
  const index = indexRememberedNamesByMerchant([
    codeRow(SABRA, 'Sabra Roasted Pine Nut Hummus'),
    labelRow(PUBLIX, BEANS_LABEL, 'Greenwise Organic Black Beans'),
    labelRow(WALMART, BEANS_LABEL, 'Great Value Black Beans'),
  ]);

  it('answers per merchant across one pass of mixed lines', () => {
    // A report reads receipts from every store the budget shops at, in one
    // list. The same printed label must answer differently at each, so a
    // per-merchant view cached for the first store cannot be reused for the
    // second.
    const resolve = displayNameResolver(index);
    const beansLine = { upc: null, name: 'GW Org Beans', rawText: BEANS_RAW };
    expect(resolve(PUBLIX, beansLine)).toBe('Greenwise Organic Black Beans');
    expect(resolve(WALMART, beansLine)).toBe('Great Value Black Beans');
    expect(resolve(PUBLIX, beansLine)).toBe('Greenwise Organic Black Beans');
    // A store the budget has never corrected at keeps the stored name.
    expect(resolve('SPROUTS', beansLine)).toBe('GW Org Beans');
    // And a receipt with no merchant at all resolves on its code alone.
    expect(
      resolve(null, { upc: SABRA, name: 'BBQ Sauce', rawText: SABRA_RAW }),
    ).toBe('Sabra Roasted Pine Nut Hummus');
    expect(resolve(null, beansLine)).toBe('GW Org Beans');
  });

  it('keeps every stored name when the budget remembers nothing', () => {
    const resolve = displayNameResolver(NO_REMEMBERED_NAMES_BY_MERCHANT);
    expect(
      resolve(PUBLIX, { upc: null, name: 'GW Org Beans', rawText: BEANS_RAW }),
    ).toBe('GW Org Beans');
    expect(
      resolve(PUBLIX, { upc: null, name: null, rawText: BEANS_RAW }),
    ).toBeNull();
  });
});

/**
 * The whole-budget read itself (barcode identity R2, decisions B4/B5).
 *
 * Since migration 135 a correction writes the person's row and, inside a shared
 * budget, the budget's as well. A report that asked for the budget's rows alone
 * would show the household's name where the line-items card shows yours - one
 * product reading two ways, which is the defect this module exists to prevent -
 * so what is asserted here is the STATEMENT: both owners selected, gated on the
 * caller's accepted membership, and the precedence resolved per key by
 * `DISTINCT ON` rather than by an ordering nothing downstream mentions.
 */
describe('fetchRememberedNamesByMerchant (R2)', () => {
  /** A `sql` stub that captures the statement and answers with `rows`. */
  function readingSql(rows: RememberedNameRow[]) {
    const seen: string[] = [];
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      seen.push(strings.join(' ').replace(/\s+/g, ' ').trim());
      void values;
      return Promise.resolve(rows);
    };
    return {
      seen,
      sql: fn as unknown as Parameters<
        typeof fetchRememberedNamesByMerchant
      >[2],
    };
  }

  it('selects BOTH owners under one membership check', async () => {
    const { seen, sql } = readingSql([]);
    await fetchRememberedNamesByMerchant(PG_USER, BUDGET, sql);

    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('rpn.owner_user_id =');
    expect(seen[0]).toContain('rpn.owner_budget_id =');
    expect(seen[0]).toContain('FROM budget_access ba');
    expect(seen[0]).toContain('ba.accepted_at IS NOT NULL');
  });

  it('resolves each key on its own arm, the person’s row first', async () => {
    const { seen, sql } = readingSql([]);
    await fetchRememberedNamesByMerchant(PG_USER, BUDGET, sql);

    // One row per code and one per (merchant, label), the person's winning.
    expect(seen[0]).toContain('SELECT DISTINCT ON (upc)');
    expect(seen[0]).toContain('ORDER BY upc, mine DESC');
    expect(seen[0]).toContain('SELECT DISTINCT ON (merchant, abbreviation)');
    expect(seen[0]).toContain('ORDER BY merchant, abbreviation, mine DESC');
    // And each arm returns ONLY the key it resolved: a stored row carries both,
    // so a budget-owned row pulled in by its CODE would otherwise file its
    // LABEL over the person's.
    expect(seen[0]).toContain('NULL::text AS merchant');
    expect(seen[0]).toContain('NULL::text AS upc');
  });

  it('indexes what the two arms returned', async () => {
    const { sql } = readingSql([
      codeRow(SABRA, 'Sabra Roasted Pine Nut Hummus'),
      labelRow(PUBLIX, BEANS_LABEL, 'Greenwise Organic Black Beans'),
    ]);
    const index = await fetchRememberedNamesByMerchant(PG_USER, BUDGET, sql);

    expect(index.byCode.get(SABRA)).toBe('Sabra Roasted Pine Nut Hummus');
    expect(index.byMerchant.get(PUBLIX)?.get(BEANS_LABEL)).toBe(
      'Greenwise Organic Black Beans',
    );
  });
});
