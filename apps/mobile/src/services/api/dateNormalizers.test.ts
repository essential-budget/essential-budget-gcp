/**
 * Identity-preservation tests for the date normalizers (finding C-M1).
 *
 * EntityStateStore re-runs these over whole collections on every write;
 * they must return the ORIGINAL object when nothing needed conversion so
 * referential equality survives for untouched rows (React.memo depends on
 * it), and must still convert string dates from API/SSE payloads.
 */

import { describe, it, expect } from 'vitest';
import {
  normalizeScheduleDates,
  normalizeItemDates,
  normalizeChangeDates,
  normalizeHistoryDates,
} from './dateNormalizers';
import type {
  Item,
  ItemEventChange,
  HistoryItem,
  Schedule,
} from '@my-eb-app/shared/types/budget-tracker';

const noon = new Date('2026-06-01T16:00:00.000Z');

describe('dateNormalizers identity preservation (C-M1)', () => {
  it('normalizeScheduleDates returns the SAME object when dates are already Dates', () => {
    const schedule = { on: noon, beg: noon, end: noon } as unknown as Schedule;
    expect(normalizeScheduleDates(schedule)).toBe(schedule);
  });

  it('normalizeScheduleDates converts string dates into Dates (new object)', () => {
    const schedule = { on: '2026-06-01' } as unknown as Schedule;
    const result = normalizeScheduleDates(schedule);
    expect(result).not.toBe(schedule);
    expect(result.on).toBeInstanceOf(Date);
  });

  it('normalizeItemDates returns the SAME item when every schedule is normalized', () => {
    const item = {
      id: 'i1',
      nm: 'Rent',
      sch: [{ on: noon } as unknown as Schedule],
    } as unknown as Item;
    expect(normalizeItemDates(item)).toBe(item);
  });

  it('normalizeItemDates returns a new item only when a schedule converts', () => {
    const normalizedSch = { on: noon } as unknown as Schedule;
    const rawSch = { on: '2026-06-01' } as unknown as Schedule;
    const item = {
      id: 'i1',
      nm: 'Rent',
      sch: [normalizedSch, rawSch],
    } as unknown as Item;

    const result = normalizeItemDates(item);
    expect(result).not.toBe(item);
    // Untouched schedule keeps its identity even inside a converted item.
    expect(result.sch![0]).toBe(normalizedSch);
    expect(result.sch![1].on).toBeInstanceOf(Date);
  });

  it('normalizeChangeDates returns the SAME change when payOn/pdOn/txs are normalized', () => {
    const change = {
      id: 'c1',
      payOn: noon,
      pdOn: noon,
      txs: [{ id: 't1', date: noon, amount: 100 }],
    } as unknown as ItemEventChange;
    expect(normalizeChangeDates(change)).toBe(change);
  });

  it('normalizeChangeDates converts only the transactions that need it', () => {
    const normalizedTx = { id: 't1', date: noon, amount: 100 };
    const change = {
      id: 'c1',
      payOn: noon,
      txs: [normalizedTx, { id: 't2', date: '2026-06-02', amount: 200 }],
    } as unknown as ItemEventChange;

    const result = normalizeChangeDates(change);
    expect(result).not.toBe(change);
    expect(result.txs![0]).toBe(normalizedTx as never);
    expect(result.txs![1].date).toBeInstanceOf(Date);
  });

  it('normalizeHistoryDates returns the SAME item when dt/due/pd are normalized', () => {
    const history = {
      id: 'h1',
      dt: noon,
      due: noon,
      pd: noon,
    } as unknown as HistoryItem;
    expect(normalizeHistoryDates(history)).toBe(history);
  });

  it('a whole-collection map over normalized items preserves every element identity', () => {
    const items = [
      { id: 'a', sch: [{ on: noon } as unknown as Schedule] },
      { id: 'b', sch: [] },
      { id: 'c' },
    ] as unknown as Item[];

    const mapped = items.map(normalizeItemDates);
    mapped.forEach((item, i) => expect(item).toBe(items[i]));
  });
});
