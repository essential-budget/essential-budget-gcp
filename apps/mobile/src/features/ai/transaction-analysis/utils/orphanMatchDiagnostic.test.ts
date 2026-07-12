import { describe, it, expect, vi } from 'vitest';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import { buildOrphanDiagnostic, logOrphanMatch } from './orphanMatchDiagnostic';

vi.mock(
  '@/core/features/error-logging/repositories/ApiErrorRepository',
  () => ({
    ApiErrorRepository: class {
      logError = vi.fn(async () => undefined);
    },
  }),
);

const buildEvent = (itemId: string, pos: number): FlowEvent =>
  ({ item: { id: itemId }, pos }) as unknown as FlowEvent;

const baseMatch = {
  itemId: 'item-1',
  eventPos: 5,
  transaction: {
    hash: 'abcdef1234567890',
    date: '2026-04-20',
    amount: -16572,
    description: 'WALMART STORE #1234 BENTONVILLE AR',
  },
};

describe('buildOrphanDiagnostic', () => {
  it('classifies "item_not_in_events" when no event has the matched itemId', () => {
    const result = buildOrphanDiagnostic(
      baseMatch,
      [buildEvent('different-item', 1)],
      { source: 'enhance-matches', batchesResolved: 2 },
    );
    expect(result.diagnosis).toBe('item_not_in_events');
    expect(result.eventsForItemCount).toBe(0);
    expect(result.presentPositionsForItem).toEqual([]);
  });

  it('classifies "pos_missing_for_item" when item exists but not at the matched pos', () => {
    // The cascade scenario: event at pos 5 was resolved and filtered out;
    // item still has events at other positions. Diagnosis should reflect
    // that the matched position specifically is gone.
    const result = buildOrphanDiagnostic(
      baseMatch,
      [
        buildEvent('item-1', 1),
        buildEvent('item-1', 2),
        buildEvent('item-1', 6),
      ],
      { source: 'enhance-matches', batchesResolved: 1 },
    );
    expect(result.diagnosis).toBe('pos_missing_for_item');
    expect(result.eventsForItemCount).toBe(3);
    expect(result.presentPositionsForItem).toEqual([1, 2, 6]);
  });

  it('classifies "event_present_but_filter_returned_undefined" when itemId+pos both exist', () => {
    // Only fires if the modal's `find` returned undefined despite a match
    // being present — would indicate an equality bug. We log it so we'd
    // notice if it ever happened.
    const result = buildOrphanDiagnostic(baseMatch, [buildEvent('item-1', 5)], {
      source: 'enhance-matches',
      batchesResolved: 0,
    });
    expect(result.diagnosis).toBe(
      'event_present_but_filter_returned_undefined',
    );
  });

  it('truncates transaction description to 80 chars to avoid logging full memos', () => {
    const longDesc = 'X'.repeat(200);
    const result = buildOrphanDiagnostic(
      {
        ...baseMatch,
        transaction: { ...baseMatch.transaction, description: longDesc },
      },
      [],
      { source: 'enhance-matches', batchesResolved: 0 },
    );
    expect(result.txDescPrefix?.length).toBe(80);
  });

  it('truncates transaction hash to 8 chars (enough for correlation, no over-share)', () => {
    const result = buildOrphanDiagnostic(baseMatch, [], {
      source: 'enhance-matches',
      batchesResolved: 0,
    });
    expect(result.txHashPrefix).toBe('abcdef12');
  });

  it('caps presentPositionsForItem to 20 entries for items with many events', () => {
    const events = Array.from({ length: 50 }, (_, i) =>
      buildEvent('item-1', i + 1),
    );
    const result = buildOrphanDiagnostic(
      { ...baseMatch, eventPos: 999 },
      events,
      { source: 'enhance-matches', batchesResolved: 0 },
    );
    expect(result.presentPositionsForItem.length).toBe(20);
    expect(result.eventsForItemCount).toBe(50);
  });

  it('forwards source and batchesResolved into the payload for filtering in production logs', () => {
    const result = buildOrphanDiagnostic(baseMatch, [], {
      source: 'resolver-guard',
      batchesResolved: 3,
    });
    expect(result.src).toBe('resolver-guard');
    expect(result.batches).toBe(3);
  });
});

describe('logOrphanMatch', () => {
  it('warns to the console with the diagnostic payload and never throws', () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(() =>
      logOrphanMatch(baseMatch as never, [buildEvent('item-1', 5)], {
        budgetId: 'b-1',
        batchesResolved: 2,
      } as never),
    ).not.toThrow();

    expect(consoleWarn).toHaveBeenCalledWith(
      expect.stringContaining('event_present_but_filter_returned_undefined'),
    );
    consoleWarn.mockRestore();
  });
});
