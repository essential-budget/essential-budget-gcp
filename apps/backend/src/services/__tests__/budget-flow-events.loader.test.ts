/**
 * Unit test for loadBudgetFlowEvents (the canonical event-loading helper). It
 * proves the helper's OWN orchestration without a database: it fetches the
 * budget's Flows + change records + accounts + categories through the
 * repositories (here driven by an injected capturing sql client that returns no
 * rows) and hands them to the shared calculator (injected as a spy), then returns
 * both the Flows and the events. The real occurrence math is proven in the shared
 * FlowEventCalculator tests; the real RLS/persistence in integration tests.
 */

import { describe, it, expect, mock } from 'bun:test';
import type postgres from 'postgres';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import { loadBudgetFlowEvents } from '../receipt/budget-flow-events.loader';

// Capturing sql client: every list query returns no rows, so each repository's
// findByBudgetId short-circuits to []. We only need the helper's wiring covered.
const emptySql = ((..._args: unknown[]) =>
  Promise.resolve([])) as unknown as postgres.TransactionSql;

describe('loadBudgetFlowEvents', () => {
  it('fetches the four inputs, runs the calculator, and returns flows + events', async () => {
    const fakeEvents = [
      { schId: 's1', pos: 0, sts: 'S' },
    ] as unknown as FlowEvent[];
    const calc = mock(() => fakeEvents);

    const result = await loadBudgetFlowEvents(
      'user-1',
      'budget-1',
      { forecastMonths: 2 },
      { transactionClient: emptySql },
      { calc: calc as never },
    );

    // An event with no schedule (and no period) is passed through untouched.
    expect(result.events).toEqual(fakeEvents);
    expect(result.flows).toEqual([]); // no rows from the empty sql
    expect(calc).toHaveBeenCalledTimes(1);
    expect(calc).toHaveBeenCalledWith({
      flows: [],
      changes: [],
      accounts: [],
      categories: [],
      forecastMonths: 2,
    });
  });

  it('fills the schedule-derived period on events that lack it (not-yet-tracking)', async () => {
    // A monthly day-1 schedule whose June event carries no period (the calculator
    // only sets it for tracking Flows). The loader reuses the calculator's own
    // period math so receipt-date -> event selection works before tracking is on.
    const monthly = { rep: true, weekly: false, evy: 1, dts: [1] };
    const events = [
      {
        schId: 's1',
        pos: 6,
        sts: 'S',
        payOn: new Date('2026-06-01T12:00:00.000Z'),
        schedule: monthly,
      },
      // An event that already has a period is left as-is.
      {
        schId: 's2',
        pos: 1,
        sts: 'S',
        payOn: new Date('2026-06-01T12:00:00.000Z'),
        schedule: monthly,
        periodStart: '2026-06-01',
        periodEnd: '2026-06-30',
      },
    ] as unknown as FlowEvent[];

    const result = await loadBudgetFlowEvents(
      'user-1',
      'budget-1',
      { forecastMonths: 2 },
      { transactionClient: emptySql },
      { calc: (() => events) as never },
    );

    expect(result.events[0].periodStart).toBe('2026-06-01');
    expect(result.events[0].periodEnd).toBe('2026-06-30');
    expect(result.events[1]).toBe(events[1]); // untouched (already had a period)
  });
});
