/**
 * Schedule and transaction-hash field mapping.
 *
 * These functions translate between the abbreviated shape the frontend sends
 * and the column names PostgreSQL stores, in both directions. A wrong mapping
 * does not throw: the destination field simply arrives `undefined` and falls
 * back to a default, so a schedule silently loses its amount or its recurrence
 * and nothing surfaces until a user notices their plan is wrong.
 *
 * The round-trip tests are the point. Each direction alone can look right while
 * the pair disagrees, and it is the pair that has to hold.
 */

import { describe, test, expect } from 'bun:test';
import {
  transformSchedule,
  transformTransactionHashes,
  transformItemData,
} from './data-transformers';

describe('transformSchedule', () => {
  const frontend = {
    am: 1800,
    tp: 'E',
    rec: true,
    dts: [1, 15],
    st: '2026-01-01T12:00:00.000Z',
    en: '2026-12-31T12:00:00.000Z',
    nts: 'rent',
    auto: true,
  };

  test('maps every frontend field to its column', () => {
    const [row] = transformSchedule([frontend], true);
    expect(row).toEqual({
      amount: 1800,
      type: 'E',
      recurring: true,
      recurring_days: [1, 15],
      start_date: new Date('2026-01-01T12:00:00.000Z'),
      end_date: new Date('2026-12-31T12:00:00.000Z'),
      notes: 'rent',
      auto_pay: true,
    });
  });

  test('maps every column back to its frontend field', () => {
    const [row] = transformSchedule(
      [
        {
          amount: 1800,
          type: 'I',
          recurring: false,
          recurring_days: [3],
          start_date: '2026-02-01',
          end_date: null,
          notes: 'salary',
          auto_pay: false,
        },
      ],
      false,
    );
    expect(row).toEqual({
      am: 1800,
      tp: 'I',
      rec: false,
      dts: [3],
      st: '2026-02-01',
      en: null,
      nts: 'salary',
      auto: false,
    });
  });

  test('survives a round trip without losing a field', () => {
    // The assertion that actually catches a one-sided rename: each direction
    // can look correct on its own while the pair disagrees.
    const [toDb] = transformSchedule([frontend], true);
    const [back] = transformSchedule([toDb as never], false);

    expect(back).toMatchObject({
      am: frontend.am,
      tp: frontend.tp,
      rec: frontend.rec,
      dts: frontend.dts,
      nts: frontend.nts,
      auto: frontend.auto,
    });
  });

  test('defaults a missing amount to 0 rather than undefined', () => {
    // `|| 0`: an undefined amount reaching an integer column is an insert
    // error, and a NULL there would break every balance projection downstream.
    const [row] = transformSchedule([{}], true);
    expect(row!.amount).toBe(0);
    expect(row!.type).toBe('E');
    expect(row!.recurring).toBe(false);
    expect(row!.recurring_days).toEqual([]);
    expect(row!.notes).toBe('');
    expect(row!.auto_pay).toBe(false);
  });

  test('leaves absent dates null instead of Invalid Date', () => {
    // `new Date(undefined)` is Invalid Date, which Postgres rejects with an
    // opaque error rather than storing nothing.
    const [row] = transformSchedule([{ am: 1 }], true);
    expect(row!.start_date).toBeNull();
    expect(row!.end_date).toBeNull();
  });

  test('returns an empty array for a non-array input', () => {
    expect(transformSchedule(undefined as never, true)).toEqual([]);
    expect(transformSchedule(null as never, false)).toEqual([]);
  });
});

describe('transformTransactionHashes', () => {
  test('maps to columns and back', () => {
    const [toDb] = transformTransactionHashes(
      [{ h: 'abc123', t: '2026-03-01T12:00:00.000Z' }],
      true,
    );
    expect(toDb).toEqual({
      hash: 'abc123',
      timestamp: new Date('2026-03-01T12:00:00.000Z'),
    });

    const [back] = transformTransactionHashes([toDb as never], false);
    expect(back!.h).toBe('abc123');
  });

  test('leaves an absent timestamp null', () => {
    const [row] = transformTransactionHashes([{ h: 'abc' }], true);
    expect(row!.timestamp).toBeNull();
  });

  test('returns an empty array for a non-array input', () => {
    expect(transformTransactionHashes(undefined as never, true)).toEqual([]);
  });
});

describe('transformItemData', () => {
  test('renames the abbreviated schedule field and drops the original', () => {
    // Leaving `sch` in place would send an unknown column to the insert.
    const result = transformItemData({ sch: [{ am: 5 }] }, true);
    expect(result.sch).toBeUndefined();
    expect(Array.isArray(result.schedules)).toBe(true);
    expect((result.schedules as Record<string, unknown>[])[0]!.amount).toBe(5);
  });

  test('renames the abbreviated hash field and drops the original', () => {
    const result = transformItemData({ txHsh: [{ h: 'x' }] }, true);
    expect(result.txHsh).toBeUndefined();
    expect(
      (result.transaction_hashes as Record<string, unknown>[])[0]!.hash,
    ).toBe('x');
  });

  test('leaves an item with neither field untouched', () => {
    const result = transformItemData({ nm: 'Rent' }, true);
    expect(result).toEqual({ nm: 'Rent' });
  });
});
