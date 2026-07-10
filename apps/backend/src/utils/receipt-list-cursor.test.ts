import { describe, test, expect } from 'bun:test';
import {
  encodeReceiptListCursor,
  decodeReceiptListCursor,
  type ReceiptListCursor,
} from './receipt-list-cursor';

const base = {
  c: '2026-07-10T09:54:46.123456Z',
  i: '5a1f0c2e-8b1d-4d3a-9f6e-2b7c8d9e0f1a',
  d: 'desc',
} as const;

describe('receipt list cursor codec', () => {
  test('round-trips every sort variant, including null values', () => {
    const cursors: ReceiptListCursor[] = [
      { s: 'date', v: '2026-07-01', ...base },
      { s: 'amount', v: 2159, ...base, d: 'asc' },
      { s: 'amount', v: null, ...base },
      { s: 'merchant', v: 'WALMART', ...base },
      { s: 'merchant', v: null, ...base },
    ];
    for (const cursor of cursors) {
      expect(decodeReceiptListCursor(encodeReceiptListCursor(cursor))).toEqual(
        cursor,
      );
    }
  });

  test('rejects garbage: not base64, not JSON, wrong shape', () => {
    expect(decodeReceiptListCursor('not a cursor!!!')).toBeNull();
    expect(
      decodeReceiptListCursor(Buffer.from('"hi"').toString('base64url')),
    ).toBeNull();
    expect(
      decodeReceiptListCursor(
        Buffer.from('{"s":"date"}').toString('base64url'),
      ),
    ).toBeNull();
  });

  test('rejects values that could not have come from a row', () => {
    const bad = [
      // date sort with a null value: the COALESCE key is never null
      { s: 'date', v: null, ...base },
      // millisecond-precision created_at: would silently skip rows
      { s: 'date', v: '2026-07-01', ...base, c: '2026-07-10T09:54:46.123Z' },
      // non-uuid id tiebreaker
      { s: 'date', v: '2026-07-01', ...base, i: 'receipts; DROP TABLE x' },
      // fractional amount: cents are integers end to end
      { s: 'amount', v: 21.59, ...base },
      // unknown sort key
      { s: 'total', v: 1, ...base },
    ];
    for (const cursor of bad) {
      expect(
        decodeReceiptListCursor(
          Buffer.from(JSON.stringify(cursor)).toString('base64url'),
        ),
      ).toBeNull();
    }
  });
});
