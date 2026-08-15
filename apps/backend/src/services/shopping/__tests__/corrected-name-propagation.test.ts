/**
 * A corrected product name reaches the three SHOPPING read paths (D-078, R25).
 *
 * Slice I.5 re-derived the display name on the four RECEIPT paths, and stopped
 * there. These three were not in that plan's path list and kept reading
 * `name_normalized` straight out of the table, so one product read two ways in
 * one app: the receipt card and the reports called it what the user called it,
 * while the add-item bar, the trip plan and the close-out matcher still called
 * it what the scanner read.
 *
 * One test per path, each paired with the control that makes the same row stand
 * still - a budget that remembers NOTHING - so "the name moved" can never pass
 * because the fixture happened to say the corrected name already. The close-out
 * pass carries the second control D-078 asked for: the correction that must NOT
 * match, because matching on the display name cuts both ways.
 *
 * The fake `sql` tag dispatches on query text, so the REAL service code, the
 * REAL memory index and the REAL resolver run over crafted rows. What it cannot
 * prove is that the SQL is valid SQL; the same seam's statements are exercised
 * against a real Postgres in `integration-tests/receipt-display-rederivation.test.ts`.
 */

import { describe, it, expect, spyOn, afterEach } from 'bun:test';
import type postgres from 'postgres';
import type {
  ShoppingList,
  ShoppingListItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import { ShoppingListRepository } from '../../../repositories/shopping-list.repository';
import { getAddItemSuggestions } from '../autocomplete.service';
import { getListStoreComparison } from '../store-comparison.service';
import { closeoutShoppingListForReceipt } from '../closeout.service';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '33333333-3333-4333-8333-333333333333';
const LIST = '44444444-4444-4444-8444-444444444444';
const ITEM = '55555555-5555-4555-8555-555555555555';

/** Publix prints no product code, so this product is remembered by its LABEL. */
const BEANS_RAW = 'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F';
const BEANS_LABEL = 'GW ORG LS BLK BNS';
const BEANS_PARSED = 'GW Org Ls Blk Bns';
const BEANS_CORRECTED = 'Greenwise Organic Black Beans';
const PUBLIX = 'PUBLIX';
const WALMART = 'WALMART';

/** One row of this budget's name memory, as `fetchRememberedNamesByMerchant`
 * selects it: the label arm carries the merchant it was recorded at (I7). */
const labelRow = (
  merchant: string,
  abbreviation: string,
  name: string,
): Record<string, unknown> => ({
  upc: null,
  merchant,
  abbreviation,
  name,
});

interface Tables {
  /** `receipt_product_names`: what this budget has corrected. */
  remembered?: Array<Record<string, unknown>>;
  suggestions?: Array<Record<string, unknown>>;
  closeoutLines?: Array<Record<string, unknown>>;
  facts?: Array<Record<string, unknown>>;
}

/**
 * A fake postgres tag dispatching on the SELECT list each read uses, so the
 * real row mapping runs over the crafted rows. It fails CLOSED: a query it does
 * not recognize returns no rows, which reddens the test that depended on it
 * rather than quietly passing it.
 */
function fakeSql(tables: Tables): postgres.Sql {
  const tag = (
    strings: TemplateStringsArray | string[],
    ..._values: unknown[]
  ): unknown => {
    const text = (Array.isArray(strings) ? strings.join(' ') : String(strings))
      .replace(/\s+/g, ' ')
      .trim();
    if (text.includes('FROM receipt_product_names')) {
      return Promise.resolve(tables.remembered ?? []);
    }
    if (text.includes('SELECT rli.product_canonical AS prod')) {
      return Promise.resolve(tables.suggestions ?? []);
    }
    if (text.includes('rli.taxonomy_version, rli.name_normalized')) {
      return Promise.resolve(tables.closeoutLines ?? []);
    }
    if (text.includes('SELECT rli.product_canonical, rli.name_normalized')) {
      return Promise.resolve(tables.facts ?? []);
    }
    return Promise.resolve([]);
  };
  return tag as unknown as postgres.Sql;
}

// --- 1. the add-item bar ----------------------------------------------------

/** One aggregated product as the autocomplete query returns it. */
const suggestionRow = (
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  prod: 'black-beans',
  nm: BEANS_PARSED,
  upc: null,
  raw_text: BEANS_RAW,
  merchant: PUBLIX,
  brand: null,
  unit: null,
  cat_hint: null,
  freq: 3,
  ...over,
});

describe('add-item autocomplete (D-078, R25)', () => {
  it('suggests the name the user gave the product, not the scanner read', async () => {
    const suggestions = await getAddItemSuggestions(
      PG_USER,
      BUDGET,
      'bl',
      8,
      fakeSql({
        suggestions: [suggestionRow()],
        remembered: [labelRow(PUBLIX, BEANS_LABEL, BEANS_CORRECTED)],
      }),
    );

    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].nm).toBe(BEANS_CORRECTED);
    // Only the LABEL moves: the canonical every price and match keys on stands.
    expect(suggestions[0].prod).toBe('black-beans');
  });

  it('control: a budget that remembers nothing keeps the stored name', async () => {
    const suggestions = await getAddItemSuggestions(
      PG_USER,
      BUDGET,
      'bl',
      8,
      fakeSql({ suggestions: [suggestionRow()], remembered: [] }),
    );

    expect(suggestions[0].nm).toBe(BEANS_PARSED);
  });

  it("control: another store's correction never renames this product (I7)", async () => {
    const suggestions = await getAddItemSuggestions(
      PG_USER,
      BUDGET,
      'bl',
      8,
      fakeSql({
        // The same printed label, corrected at a DIFFERENT register. A printed
        // label means something only at the store that printed it.
        suggestions: [suggestionRow()],
        remembered: [labelRow(WALMART, BEANS_LABEL, 'Great Value Black Beans')],
      }),
    );

    expect(suggestions[0].nm).toBe(BEANS_PARSED);
  });
});

// --- 2. the trip plan -------------------------------------------------------

/** A recent purchase date: the store comparison only reads the last year. */
function daysAgo(n: number): Date {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d;
}

/** One eligible line fact as the store-comparison loader returns it. */
const factRow = (
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  product_canonical: 'black-beans',
  name_normalized: BEANS_PARSED,
  upc: null,
  raw_text: BEANS_RAW,
  merchant_normalized: PUBLIX,
  merchant_raw: 'Publix #1041',
  receipt_date: daysAgo(10),
  unit_price: '100',
  total_price: '100',
  quantity: null,
  unit: null,
  currency: 'USD',
  user_corrected: false,
  receipt_id: RECEIPT,
  ...over,
});

/** A store prices a product only once it has bought it enough times. */
const publixBeans = [factRow(), factRow({ receipt_date: daysAgo(20) })];

describe('store comparison (D-078, R25)', () => {
  it('labels the product the way the user named it', async () => {
    const plan = await getListStoreComparison(
      PG_USER,
      BUDGET,
      [{ prod: 'black-beans', qty: 1 }],
      fakeSql({
        facts: publixBeans,
        remembered: [labelRow(PUBLIX, BEANS_LABEL, BEANS_CORRECTED)],
      }),
    );

    expect(plan.perItem).toHaveLength(1);
    expect(plan.perItem[0].name).toBe(BEANS_CORRECTED);
    // The label cannot move a figure: the plan keys on the canonical and prices.
    expect(plan.perItem[0].prod).toBe('black-beans');
    expect(plan.perItem[0].price).toBe(100);
  });

  it('control: a budget that remembers nothing keeps the stored name', async () => {
    const plan = await getListStoreComparison(
      PG_USER,
      BUDGET,
      [{ prod: 'black-beans', qty: 1 }],
      fakeSql({ facts: publixBeans, remembered: [] }),
    );

    expect(plan.perItem[0].name).toBe(BEANS_PARSED);
  });
});

// --- 3. the close-out match -------------------------------------------------

/** A receipt line the canonical pass cannot match, so the NAME pass decides. */
const closeoutLineRow = (
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  product_canonical: null,
  taxonomy_version: PRODUCT_TAXONOMY_VERSION,
  name_normalized: BEANS_PARSED,
  unit_price: 100,
  total_price: 100,
  quantity: null,
  upc: null,
  raw_text: BEANS_RAW,
  merchant_normalized: PUBLIX,
  ...over,
});

const openItem = (nm: string): ShoppingListItem =>
  ({
    id: ITEM,
    listId: LIST,
    bgt: BUDGET,
    nm,
    prod: null,
    qty: 1,
    taxonomyVer: PRODUCT_TAXONOMY_VERSION,
    chk: false,
    sort: 0,
    cre: '2026-08-01T12:00:00.000Z',
    upd: '2026-08-01T12:00:00.000Z',
    ver: 1,
  }) as unknown as ShoppingListItem;

/** The budget's single active list, which is all the close-out reads of it. */
const activeList = [{ id: LIST } as unknown as ShoppingList];

function stubList(item: ShoppingListItem) {
  spyOn(ShoppingListRepository.prototype, 'getLists').mockResolvedValue(
    activeList,
  );
  spyOn(ShoppingListRepository.prototype, 'getItems').mockResolvedValue([item]);
  return spyOn(
    ShoppingListRepository.prototype,
    'closeOutMatchedItems',
  ).mockResolvedValue(1);
}

describe('shopping-list close-out match (D-078, R25)', () => {
  afterEach(() => {
    spyOn(ShoppingListRepository.prototype, 'getLists').mockRestore();
    spyOn(ShoppingListRepository.prototype, 'getItems').mockRestore();
    spyOn(
      ShoppingListRepository.prototype,
      'closeOutMatchedItems',
    ).mockRestore();
  });

  it('matches the item the user typed against the name they gave the product', async () => {
    // The list says what the user calls it; the receipt row says what the
    // scanner read. Only the correction joins the two.
    const closeOut = stubList(openItem(BEANS_CORRECTED));

    const result = await closeoutShoppingListForReceipt({
      pgUserId: PG_USER,
      budgetId: BUDGET,
      receiptId: RECEIPT,
      sql: fakeSql({
        closeoutLines: [closeoutLineRow()],
        remembered: [labelRow(PUBLIX, BEANS_LABEL, BEANS_CORRECTED)],
      }),
    });

    expect(result.matchedCount).toBe(1);
    expect(closeOut).toHaveBeenCalledTimes(1);
    expect(closeOut.mock.calls[0][4]).toEqual([
      { itemId: ITEM, actualUnitPrice: 100, plannedUnitPrice: null },
    ]);
  });

  it('control: with nothing remembered the same pair does not match', async () => {
    const closeOut = stubList(openItem(BEANS_CORRECTED));

    const result = await closeoutShoppingListForReceipt({
      pgUserId: PG_USER,
      budgetId: BUDGET,
      receiptId: RECEIPT,
      sql: fakeSql({ closeoutLines: [closeoutLineRow()], remembered: [] }),
    });

    expect(result.matchedCount).toBe(0);
    expect(closeOut).not.toHaveBeenCalled();
  });

  it('a correction that moves the name AWAY from the item stops matching it', async () => {
    // The other half of D-078's pair. The user first typed the scanner's read
    // onto their list, then told the app the product is called something else.
    // Their latest word is the one every other surface now shows, so the match
    // follows it rather than keeping a name the app no longer displays.
    const closeOut = stubList(openItem(BEANS_PARSED));

    const result = await closeoutShoppingListForReceipt({
      pgUserId: PG_USER,
      budgetId: BUDGET,
      receiptId: RECEIPT,
      sql: fakeSql({
        closeoutLines: [closeoutLineRow()],
        remembered: [labelRow(PUBLIX, BEANS_LABEL, BEANS_CORRECTED)],
      }),
    });

    expect(result.matchedCount).toBe(0);
    expect(closeOut).not.toHaveBeenCalled();
  });
});
