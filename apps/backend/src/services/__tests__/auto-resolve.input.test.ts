/**
 * Unit Tests: auto-resolve.input
 *
 * Fixtures mirror what `usePlannerMode.ts` actually sends to
 * POST /api/budgets/match-transactions: CSV content with always-quoted
 * descriptions, the mapped event shape (itemId/amount/bnk at top level,
 * producer frequency strings like 'bi-weekly'), and the raw ItemEvent
 * shape (nested `item`). Payloads run through `AccountSectionSchema`
 * first, exactly like the route does.
 */

import { describe, it, expect } from 'bun:test';
import {
  AccountSectionSchema,
  buildAutoResolveEvent,
  buildAutoResolveInput,
  type AccountSectionPayload,
} from '../auto-resolve.input';

/** CSV exactly as `usePlannerMode.ts` builds it: header + quoted descriptions. */
const CSV_CONTENT = [
  'Date,Description,Amount,Hash',
  '2026-05-01,"NETFLIX.COM",15.99,"aaaa111122223333"',
  '2026-05-03,"WAL-MART #2392, DENVER CO",84.12,"bbbb111122223333"',
  '2026-05-04,"REFUND ACME",-10.99,"cccc111122223333"',
].join('\n');

function parseSection(payload: unknown): AccountSectionPayload {
  const parsed = AccountSectionSchema.safeParse(payload);
  expect(parsed.success).toBe(true);
  if (!parsed.success) throw new Error('unreachable');
  return parsed.data;
}

/** Mapped shape from usePlannerMode's scheduledItems transform. */
const MAPPED_EVENT = {
  itemName: 'Netflix',
  nm: 'Netflix',
  amount: 1599,
  amt: 1599,
  date: '2026-05-02',
  itemId: 'item-netflix',
  pos: 3,
  trk: false,
  bnk: 'NETFLIX',
  frequency: 'bi-weekly',
  // Period dates serialize as full ISO timestamps (noon local time)
  periodStart: '2026-05-01T18:00:00.000Z',
  periodEnd: '2026-05-31T18:00:00.000Z',
};

/** Raw ItemEvent shape (passthrough fields nested under `item`). */
const RAW_ITEM_EVENT = {
  id: 'event-9',
  nm: 'Groceries',
  amt: 30000,
  date: '2026-05-10',
  pos: 0,
  frequency: 'every 2 weeks',
  item: { id: 'item-groceries', trk: true, bnk: 'WALMART' },
};

describe('buildAutoResolveEvent', () => {
  it('maps the usePlannerMode shape faithfully', () => {
    const event = buildAutoResolveEvent(
      parseSection({
        accountName: 'Checking',
        content: '',
        scheduledItemEvents: [MAPPED_EVENT],
      }).scheduledItemEvents[0],
    );

    expect(event.itemId).toBe('item-netflix');
    expect(event.pos).toBe(3);
    expect(event.trk).toBe(false);
    expect(event.amount).toBe(1599);
    expect(event.bnk).toBe('NETFLIX');
    expect(event.itemName).toBe('Netflix');
    expect(event.date.toISOString()).toStartWith('2026-05-02');
    expect(event.periodStart?.toISOString()).toBe('2026-05-01T18:00:00.000Z');
    expect(event.periodEnd?.toISOString()).toBe('2026-05-31T18:00:00.000Z');
  });

  it('falls back to nested item fields for the raw ItemEvent shape', () => {
    const event = buildAutoResolveEvent(
      parseSection({
        accountName: 'Checking',
        content: '',
        scheduledItemEvents: [RAW_ITEM_EVENT],
      }).scheduledItemEvents[0],
    );

    expect(event.itemId).toBe('item-groceries');
    expect(event.trk).toBe(true);
    expect(event.bnk).toBe('WALMART');
    expect(event.itemName).toBe('Groceries');
    expect(event.amount).toBe(30000);
  });

  // Plan §4 item 1: producer vocabulary is normalized at this boundary so
  // the matcher's tolerance lookup never falls through to the unknown
  // bucket for known frequencies.
  it.each([
    ['bi-weekly', 'biweekly'],
    ['every 2 weeks', 'biweekly'],
    ['yearly', 'annually'],
    ['daily', 'daily'],
    ['every 3 months', 'quarterly'],
    ['monthly', 'monthly'],
  ] as const)("normalizes frontend frequency '%s' → '%s'", (raw, canonical) => {
    const event = buildAutoResolveEvent({ ...MAPPED_EVENT, frequency: raw });
    expect(event.frequency).toBe(canonical);
  });

  it("missing frequency → 'unknown' (same 5-day tolerance as the old 'monthly' default)", () => {
    const { frequency: _omitted, ...withoutFrequency } = MAPPED_EVENT;
    const event = buildAutoResolveEvent(withoutFrequency);
    expect(event.frequency).toBe('unknown');
  });
});

describe('buildAutoResolveInput', () => {
  const section = (overrides: Record<string, unknown> = {}) =>
    parseSection({
      accountId: 'acct-1',
      accountName: 'Checking',
      content: CSV_CONTENT,
      scheduledItemEvents: [MAPPED_EVENT, RAW_ITEM_EVENT],
      ...overrides,
    });

  it('parses CSV transactions with quote-stripped descriptions', () => {
    const { input } = buildAutoResolveInput([section()], new Set());
    expect(input.accounts).toHaveLength(1);
    const txs = input.accounts[0].transactions;
    expect(txs).toHaveLength(3);
    expect(txs[0].description).toBe('NETFLIX.COM');
    expect(txs[1].description).toBe('WAL-MART #2392, DENVER CO');
    expect(txs[2].amount).toBe(-1099);
  });

  it('filters already-processed hashes and reports counts', () => {
    const existing = new Set(['bbbb111122223333']);
    const { input, totalTransactions, filteredDuplicates } =
      buildAutoResolveInput([section()], existing);
    expect(totalTransactions).toBe(3);
    expect(filteredDuplicates).toBe(1);
    expect(input.accounts[0].transactions.map((t) => t.hash)).toEqual([
      'aaaa111122223333',
      'cccc111122223333',
    ]);
    expect(input.existingHashes).toBe(existing);
  });

  it('maps all events and preserves account identity', () => {
    const { input } = buildAutoResolveInput([section()], new Set());
    const account = input.accounts[0];
    expect(account.accountId).toBe('acct-1');
    expect(account.accountName).toBe('Checking');
    expect(account.events).toHaveLength(2);
    expect(account.events.map((e) => e.frequency)).toEqual([
      'biweekly',
      'biweekly',
    ]);
  });

  it('handles multiple sections with per-section duplicate counting', () => {
    const result = buildAutoResolveInput(
      [section(), section({ accountId: 'acct-2', accountName: 'Savings' })],
      new Set(['aaaa111122223333']),
    );
    expect(result.input.accounts).toHaveLength(2);
    expect(result.totalTransactions).toBe(6);
    expect(result.filteredDuplicates).toBe(2);
  });

  it('defaults missing scheduledItemEvents to an empty list', () => {
    const parsed = parseSection({
      accountName: 'Checking',
      content: CSV_CONTENT,
    });
    const { input } = buildAutoResolveInput([parsed], new Set());
    expect(input.accounts[0].events).toEqual([]);
  });
});
