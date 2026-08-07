/**
 * Pure unit tests for the receipt scan-quota policy: the FREE allowance window
 * anchored to the user's sign-up day. (Premium has no count cap - it is bounded
 * by the shared monthly AI dollar budget - so there is no premium policy here.)
 */

import { describe, test, it, expect } from 'bun:test';
import {
  anniversaryWindowStart,
  freeScanLimit,
  RECEIPT_QUOTA_FREE_MONTHLY,
  RECEIPT_QUOTA_FREE_FIRST_MONTH,
} from '../receipt-quota';

// Owner decision 2026-06-13: the FREE monthly allowance resets on the user's
// sign-up day each month, not the calendar 1st.
describe('anniversaryWindowStart', () => {
  const signup14th = new Date('2026-03-14T09:30:00.000Z');

  test('anchors to the signup day; current month once that day has passed', () => {
    expect(
      anniversaryWindowStart(
        signup14th,
        new Date('2026-06-20T12:00:00Z'),
      ).toISOString(),
    ).toBe('2026-06-14T00:00:00.000Z');
  });

  test('on the reset day itself, the window opens that day', () => {
    expect(
      anniversaryWindowStart(
        signup14th,
        new Date('2026-06-14T00:00:00.000Z'),
      ).toISOString(),
    ).toBe('2026-06-14T00:00:00.000Z');
  });

  test('before the reset day, the window opened last month', () => {
    expect(
      anniversaryWindowStart(
        signup14th,
        new Date('2026-06-10T12:00:00Z'),
      ).toISOString(),
    ).toBe('2026-05-14T00:00:00.000Z');
  });

  test('a 31st signup clamps to the last day of a 30-day month', () => {
    expect(
      anniversaryWindowStart(
        new Date('2026-01-31T00:00:00Z'),
        new Date('2026-06-30T12:00:00Z'),
      ).toISOString(),
    ).toBe('2026-06-30T00:00:00.000Z');
  });

  test('a 31st signup clamps in February and rolls back to January (31)', () => {
    // Feb anchor clamps to the 28th; mid-Feb is before it, so the window opened
    // on Jan 31.
    expect(
      anniversaryWindowStart(
        new Date('2026-01-31T00:00:00Z'),
        new Date('2026-02-15T12:00:00Z'),
      ).toISOString(),
    ).toBe('2026-01-31T00:00:00.000Z');
  });

  test('handles the January -> December year rollover', () => {
    expect(
      anniversaryWindowStart(
        new Date('2025-05-20T00:00:00Z'),
        new Date('2026-01-10T12:00:00Z'),
      ).toISOString(),
    ).toBe('2025-12-20T00:00:00.000Z');
  });
});

describe('freeScanLimit (first-month boost, owner 2026-08-07)', () => {
  it('gives the first anniversary window the first-month allowance', () => {
    const anchor = new Date('2026-08-07T14:30:00Z');
    expect(freeScanLimit(anchor, new Date('2026-08-07T00:00:00Z'))).toBe(
      RECEIPT_QUOTA_FREE_FIRST_MONTH,
    );
  });

  it('drops to the standard monthly allowance from the second window on', () => {
    const anchor = new Date('2026-08-07T14:30:00Z');
    expect(freeScanLimit(anchor, new Date('2026-09-07T00:00:00Z'))).toBe(
      RECEIPT_QUOTA_FREE_MONTHLY,
    );
  });

  it('handles the short-month clamp (a 31st anchor resets on Feb 28)', () => {
    const anchor = new Date('2026-01-31T09:00:00Z');
    expect(freeScanLimit(anchor, new Date('2026-01-31T00:00:00Z'))).toBe(
      RECEIPT_QUOTA_FREE_FIRST_MONTH,
    );
    expect(freeScanLimit(anchor, new Date('2026-02-28T00:00:00Z'))).toBe(
      RECEIPT_QUOTA_FREE_MONTHLY,
    );
  });

  it('never boosts without an anchor', () => {
    expect(freeScanLimit(null, new Date('2026-08-07T00:00:00Z'))).toBe(
      RECEIPT_QUOTA_FREE_MONTHLY,
    );
  });
});
