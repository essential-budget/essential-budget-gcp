/**
 * useCashFlowPeriod + useCashFlowNavigation: the shared chart period/
 * navigation seams over real chartUtils. Pay-period mode extracts income
 * dates from the flow events (single source of truth) and the navigation
 * flags reflect whether data exists around the selected period.
 */

import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { DateUtils, TimeUnit } from '@my-eb-app/shared';
import {
  FlowEventStatus,
  type FlowEvent,
  type Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { useCashFlowPeriod } from './useCashFlowPeriod';
import { useCashFlowNavigation } from './useCashFlowNavigation';

const categories = [
  { id: 'cat-i', nm: 'Income', typ: 'I' },
  { id: 'cat-e', nm: 'Bills', typ: 'E' },
] as unknown as Category[];

function event(
  dateIso: string,
  catId: 'cat-i' | 'cat-e',
  over: Record<string, unknown> = {},
): FlowEvent {
  const payOn = DateUtils.toDateAtNoon(dateIso);
  return {
    header: false,
    id: `e-${dateIso}-${catId}`,
    index: 0,
    schId: 'sch-1',
    pos: 1,
    nm: 'Event',
    displayName: 'Event',
    sort: 0,
    amt: 1000,
    effAmt: 1000,
    remAmt: 1000,
    actAmt: 1000,
    txTotal: 0,
    sts: FlowEventStatus.Scheduled,
    dueOn: payOn,
    payOn,
    adj: 0,
    totals: [],
    schedule: {},
    item: {
      id: `item-${catId}`,
      nm: 'Item',
      cat: catId,
      category: categories.find((c) => c.id === catId),
    },
    ...over,
  } as unknown as FlowEvent;
}

describe('useCashFlowPeriod', () => {
  it('extracts pay-period income dates from the flow events and derives the range', () => {
    const today = DateUtils.toDateAtNoon(new Date());
    const in10 = DateUtils.addTime(today, 10, TimeUnit.Day)
      .toISOString()
      .slice(0, 10);
    const events = [
      event(in10, 'cat-i'),
      event(in10, 'cat-e'), // expense: never a period anchor
    ];

    const { result } = renderHook(() =>
      useCashFlowPeriod({
        itemEvents: events,
        categories,
        selectedPeriod: 'payperiod',
        periodOffset: 0,
      }),
    );

    expect(result.current.payPeriodIncomeDates).toHaveLength(1);
    expect(result.current.periodDateRange.startDate).toBeInstanceOf(Date);
    expect(
      result.current.periodDateRange.endDate.getTime(),
    ).toBeGreaterThanOrEqual(
      result.current.periodDateRange.startDate.getTime(),
    );
  });

  it('returns no income dates outside pay-period mode', () => {
    const { result } = renderHook(() =>
      useCashFlowPeriod({
        itemEvents: [event('2026-07-05', 'cat-i')],
        categories,
        selectedPeriod: 'monthly',
        periodOffset: 0,
      }),
    );
    expect(result.current.payPeriodIncomeDates).toEqual([]);
  });
});

describe('useCashFlowNavigation', () => {
  it('reports forward navigation when future data exists and notifies the parent', () => {
    const today = DateUtils.toDateAtNoon(new Date());
    const nextMonthIso = DateUtils.addTime(today, 35, TimeUnit.Day)
      .toISOString()
      .slice(0, 10);
    const onNavigationStateChange = vi.fn();

    const { result } = renderHook(() =>
      useCashFlowNavigation({
        itemEvents: [event(nextMonthIso, 'cat-e')],
        mergedEvents: undefined,
        categories,
        selectedPeriod: 'monthly',
        periodOffset: 0,
        payPeriodIncomeDates: [],
        earliestHistoryDate: null,
        onNavigationStateChange,
      }),
    );

    expect(result.current.canNavigateNext).toBe(true);
    expect(onNavigationStateChange).toHaveBeenCalledWith(
      result.current.canNavigatePrevious,
      true,
    );
  });

  it('blocks forward navigation when nothing lies ahead', () => {
    const { result } = renderHook(() =>
      useCashFlowNavigation({
        itemEvents: [event('2020-01-05', 'cat-e')],
        mergedEvents: undefined,
        categories,
        selectedPeriod: 'monthly',
        periodOffset: 0,
        payPeriodIncomeDates: [],
        earliestHistoryDate: null,
        onNavigationStateChange: vi.fn(),
      }),
    );
    expect(result.current.canNavigateNext).toBe(false);
  });
});
