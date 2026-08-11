/**
 * The price-low push names the product the way THIS budget does (I.5, I9).
 *
 * A push that repeats a misread the user has already corrected reads as the app
 * ignoring them, and it is the one surface where the name is the whole message
 * ("Milk just hit the lowest price you've seen"). The name is resolved AFTER a
 * low is picked, so a scan that sets no low costs no extra query - which is
 * itself asserted here, because a read moved earlier would cost one on every
 * interactive scan.
 *
 * The fake `sql` tag dispatches on query text so the real detection, pricing and
 * resolution run over crafted rows; the SQL is exercised against a real database
 * in `integration-tests/receipt-display-rederivation.test.ts`.
 */

import { describe, it, expect, mock, beforeEach, afterAll } from 'bun:test';
import type postgres from 'postgres';

const PUBLIX = 'PUBLIX';
const WALMART = 'WALMART';
const MILK_RAW = 'GW ORG WHL MILK 2.79 F';
const MILK_LABEL = 'GW ORG WHL MILK';
const MILK_PARSED = 'GW Org Whl Milk';
const MILK_CORRECTED = 'Greenwise Organic Whole Milk';

interface Fixture {
  newLines?: Array<Record<string, unknown>>;
  history?: Array<Record<string, unknown>>;
  remembered?: Array<Record<string, unknown>>;
  merchant?: string | null;
}

let queries: string[] = [];

function fakeSql(fixture: Fixture): postgres.Sql {
  const tag = (
    strings: TemplateStringsArray | string[],
    ..._values: unknown[]
  ): unknown => {
    const text = Array.isArray(strings) ? strings.join(' ') : String(strings);
    queries.push(text.replace(/\s+/g, ' ').trim());
    if (text.includes('FROM receipt_product_names')) {
      return Promise.resolve(fixture.remembered ?? []);
    }
    if (text.includes('FROM receipt_line_items rli')) {
      return Promise.resolve(fixture.history ?? []);
    }
    if (text.includes('FROM receipt_line_items')) {
      return Promise.resolve(fixture.newLines ?? []);
    }
    if (text.includes('FROM receipts')) {
      return Promise.resolve([
        {
          merchant_raw: 'Publix',
          merchant_normalized:
            fixture.merchant === undefined ? PUBLIX : fixture.merchant,
          currency: 'USD',
        },
      ]);
    }
    return { fragment: text };
  };
  return tag as unknown as postgres.Sql;
}

const createReceiptPriceLowNotification = mock(
  async (_pgUserId: string, _data: Record<string, unknown>, _uid?: string) =>
    true,
);

// Gated exactly like the other module mocks in this suite: `mock.module` patches
// the namespace process-wide with no unmock, so an ungated stub would BE the
// notification repository for every file that runs after this one (D-034).
let priceWatchMockActive = true;
afterAll(() => {
  priceWatchMockActive = false;
});
const realNotificationRepo = await import(
  '../../repositories/notification.repository'
);
mock.module('../../repositories/notification.repository', () => ({
  ...realNotificationRepo,
  createNotificationRepository: (
    ...args: Parameters<
      typeof realNotificationRepo.createNotificationRepository
    >
  ) =>
    priceWatchMockActive
      ? ({
          createReceiptPriceLowNotification,
        } as unknown as ReturnType<
          typeof realNotificationRepo.createNotificationRepository
        >)
      : realNotificationRepo.createNotificationRepository(...args),
}));

const { detectAndNotifyReceiptLow } = await import(
  '../receipt-price-watch.service'
);

/** The scanned line: a new low against the history below. */
const cheapMilk = {
  prod: 'milk',
  name: MILK_PARSED,
  unit_price: '199',
  total_price: '199',
  quantity: null,
  unit: null,
  upc: null,
  raw_text: MILK_RAW,
};
/** The same product, dearer, on an earlier receipt. */
const dearerMilk = {
  prod: 'milk',
  name: MILK_PARSED,
  unit_price: '279',
  total_price: '279',
  quantity: null,
  unit: null,
};

const labelMemory = (merchant: string, name: string) => ({
  upc: null,
  merchant,
  abbreviation: MILK_LABEL,
  name,
});

beforeEach(() => {
  queries = [];
  createReceiptPriceLowNotification.mockClear();
});

describe('the price-low push names the product this budget corrected (I.5)', () => {
  it("sends the budget's own name, not the name the scan just stored", async () => {
    const result = await detectAndNotifyReceiptLow(
      'user-1',
      'budget-1',
      'receipt-1',
      'firebase-1',
      fakeSql({
        newLines: [cheapMilk],
        history: [dearerMilk],
        remembered: [labelMemory(PUBLIX, MILK_CORRECTED)],
      }),
    );
    expect(result.notified).toBe(true);
    const [, data] = createReceiptPriceLowNotification.mock.calls[0]!;
    expect(data.productName).toBe(MILK_CORRECTED);
    // The price and the product key are the detection's, untouched by the name.
    expect(data.priceCents).toBe(199);
    expect(data.product).toBe('milk');
  });

  it('ignores a label recorded at another store, and keeps the stored name (I7)', async () => {
    await detectAndNotifyReceiptLow(
      'user-1',
      'budget-1',
      'receipt-1',
      'firebase-1',
      fakeSql({
        newLines: [cheapMilk],
        history: [dearerMilk],
        remembered: [labelMemory(WALMART, MILK_CORRECTED)],
      }),
    );
    const [, data] = createReceiptPriceLowNotification.mock.calls[0]!;
    expect(data.productName).toBe(MILK_PARSED);
  });

  it('falls back to the canonical product when the line stores no name', async () => {
    await detectAndNotifyReceiptLow(
      'user-1',
      'budget-1',
      'receipt-1',
      'firebase-1',
      fakeSql({
        newLines: [{ ...cheapMilk, name: null }],
        history: [dearerMilk],
      }),
    );
    const [, data] = createReceiptPriceLowNotification.mock.calls[0]!;
    expect(data.productName).toBe('milk');
  });

  it('costs no memory read when the scan sets no low', async () => {
    // The read happens only once a push is actually going out; moving it earlier
    // would put a query on every interactive scan for nothing.
    const result = await detectAndNotifyReceiptLow(
      'user-1',
      'budget-1',
      'receipt-1',
      'firebase-1',
      fakeSql({
        newLines: [{ ...cheapMilk, unit_price: '350', total_price: '350' }],
        history: [dearerMilk],
        remembered: [labelMemory(PUBLIX, MILK_CORRECTED)],
      }),
    );
    expect(result.notified).toBe(false);
    expect(queries.some((q) => q.includes('FROM receipt_product_names'))).toBe(
      false,
    );
    expect(createReceiptPriceLowNotification).not.toHaveBeenCalled();
  });
});
