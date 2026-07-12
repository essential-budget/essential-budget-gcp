import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  getEventsForPeriod,
  aggregatePeriodData,
  getPeriodDisplayName,
  getUpcomingBills,
  PeriodEventData,
} from './periodUtils';
import type {
  FlowEvent,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';
import type { PeriodType } from '../components/charts/PeriodSelector';

// Helper to create a minimal Category for testing
function createCategory(
  id: string,
  typ: 'I' | 'E' | 'T',
  nm = 'Test Category',
): Category {
  return { id, nm, typ, bgt: '', upd: '', sort: 0 } as Category;
}

// Helper to create a minimal FlowEvent for testing.
// Mirrors the fixture style used in chartDataMerger.test.ts.
function createItemEvent(
  overrides: Partial<FlowEvent> & {
    item?: Partial<FlowEvent['item']>;
  } = {},
): FlowEvent {
  return {
    header: false,
    id: 'event-1',
    index: 0,
    schId: 'sch1',
    pos: 0,
    nm: 'Test Event',
    displayName: 'Test Event',
    sort: 0,
    amt: 100,
    effAmt: 100,
    remAmt: 100,
    actAmt: 100,
    txTotal: 0,
    sts: FlowEventStatus.Scheduled,
    stsFormatted: 'Scheduled',
    dueOn: DateUtils.toDateAtNoon('2026-06-10'),
    payOn: DateUtils.toDateAtNoon('2026-06-10'),
    adj: 0,
    totals: [],
    schedule: {} as any,
    ...overrides,
    item: {
      id: 'item1',
      nm: 'Test Item',
      cat: 'cat-E',
      bgt: 'budget1',
      category: createCategory('cat-E', 'E'),
      ...overrides.item,
    } as any,
  };
}

// Convenience: an event of a specific category type at a specific date
function createTypedEvent(
  typ: 'I' | 'E' | 'T',
  effAmt: number,
  payOn: Date,
  overrides: Partial<FlowEvent> = {},
): FlowEvent {
  return createItemEvent({
    payOn,
    effAmt,
    ...overrides,
    item: {
      cat: `cat-${typ}`,
      category: createCategory(`cat-${typ}`, typ),
    },
  });
}

// Helper to hand-build a dailyData map entry for aggregatePeriodData tests
function makeDayEntry(
  dateStr: string,
  income: number,
  expense: number,
  eventCount = 1,
): [string, PeriodEventData] {
  const date = DateUtils.toDateAtNoon(dateStr);
  return [
    dateStr,
    {
      date,
      income,
      expense,
      net: income - expense,
      events: Array.from({ length: eventCount }, () => ({}) as FlowEvent),
    },
  ];
}

const noon = (dateStr: string) => DateUtils.toDateAtNoon(dateStr);

describe('periodUtils', () => {
  describe('getEventsForPeriod', () => {
    // June 2026 at local noon; passing explicit dateRange keeps these
    // tests independent of the system clock.
    const juneRange = {
      startDate: noon('2026-06-01'),
      endDate: noon('2026-07-01'),
    };

    it('sums income and expense from effAmt converted to major units, net = income - expense', () => {
      const events = [
        createTypedEvent('I', 12345, noon('2026-06-10')), // $123.45 income
        createTypedEvent('E', 5000, noon('2026-06-10')), // $50.00 expense
      ];

      const { dailyData, periodStart, periodEnd } = getEventsForPeriod(
        events,
        [],
        'USD',
        'monthly',
        0,
        juneRange,
      );

      expect(periodStart).toEqual(juneRange.startDate);
      expect(periodEnd).toEqual(juneRange.endDate);

      const day = dailyData.get('2026-06-10');
      expect(day).toBeDefined();
      expect(day!.income).toBe(123.45);
      expect(day!.expense).toBe(50);
      expect(day!.net).toBeCloseTo(73.45);
      expect(day!.events).toHaveLength(2);
    });

    it('uses Math.abs(effAmt): a negative effAmt still adds magnitude', () => {
      const events = [createTypedEvent('E', -2500, noon('2026-06-10'))];

      const { dailyData } = getEventsForPeriod(
        events,
        [],
        'USD',
        'monthly',
        0,
        juneRange,
      );

      const day = dailyData.get('2026-06-10');
      expect(day!.expense).toBe(25);
      expect(day!.net).toBe(-25);
    });

    it('excludes transfers from income/expense/net but keeps them in the events array', () => {
      const events = [
        createTypedEvent('T', 10000, noon('2026-06-10')),
        createTypedEvent('I', 2000, noon('2026-06-10')),
      ];

      const { dailyData } = getEventsForPeriod(
        events,
        [],
        'USD',
        'monthly',
        0,
        juneRange,
      );

      const day = dailyData.get('2026-06-10');
      expect(day!.income).toBe(20); // Only the income event
      expect(day!.expense).toBe(0);
      expect(day!.net).toBe(20);
      expect(day!.events).toHaveLength(2); // Transfer still present
    });

    it('keeps deleted events in the events array but they contribute 0 to totals', () => {
      const events = [
        createTypedEvent('E', 9999, noon('2026-06-10'), {
          sts: FlowEventStatus.Deleted,
        }),
        createTypedEvent('E', 1000, noon('2026-06-10')),
      ];

      const { dailyData } = getEventsForPeriod(
        events,
        [],
        'USD',
        'monthly',
        0,
        juneRange,
      );

      const day = dailyData.get('2026-06-10');
      expect(day!.expense).toBe(10); // Only the scheduled event
      expect(day!.events).toHaveLength(2); // Deleted event still in array
    });

    it('includes events exactly at startDate and excludes events exactly at endDate', () => {
      const range = {
        startDate: noon('2026-06-10'),
        endDate: noon('2026-06-12'),
      };
      const events = [
        createTypedEvent('E', 1000, noon('2026-06-10')), // At start: included
        createTypedEvent('E', 2000, noon('2026-06-12')), // At end: excluded
      ];

      const { dailyData } = getEventsForPeriod(
        events,
        [],
        'USD',
        'monthly',
        0,
        range,
      );

      expect(dailyData.has('2026-06-10')).toBe(true);
      expect(dailyData.has('2026-06-12')).toBe(false);
      expect(dailyData.size).toBe(1);
    });

    it('normalizes payOn with toDateAtNoon before boundary comparison (UTC-noon dates land in the right period)', () => {
      // Backend history dates arrive at noon UTC. Without normalization a
      // noon-UTC date compares as before the local-noon period start in
      // US timezones and would be wrongly excluded.
      const utcNoonPayOn = new Date('2026-03-10T12:00:00.000Z');
      const range = {
        startDate: noon('2026-03-10'),
        endDate: noon('2026-03-11'),
      };
      const events = [createTypedEvent('I', 5000, utcNoonPayOn)];

      const { dailyData } = getEventsForPeriod(
        events,
        [],
        'USD',
        'monthly',
        0,
        range,
      );

      // dateKey is derived from payOn.toISOString()
      expect(dailyData.has('2026-03-10')).toBe(true);
      expect(dailyData.get('2026-03-10')!.income).toBe(50);
    });

    it('accumulates same-day events in one map entry and creates separate entries per day', () => {
      const events = [
        createTypedEvent('I', 1000, noon('2026-06-10')),
        createTypedEvent('I', 2500, noon('2026-06-10')),
        createTypedEvent('E', 3000, noon('2026-06-11')),
      ];

      const { dailyData } = getEventsForPeriod(
        events,
        [],
        'USD',
        'monthly',
        0,
        juneRange,
      );

      expect(dailyData.size).toBe(2);
      expect(dailyData.get('2026-06-10')!.income).toBe(35);
      expect(dailyData.get('2026-06-10')!.events).toHaveLength(2);
      expect(dailyData.get('2026-06-11')!.expense).toBe(30);
      expect(dailyData.get('2026-06-11')!.events).toHaveLength(1);
    });

    it('falls back to the categories array lookup when the embedded category lacks typ', () => {
      const event = createItemEvent({
        payOn: noon('2026-06-10'),
        effAmt: 4000,
        item: {
          cat: 'cat1',
          // Partial category without typ (e.g., history-derived during SSE refresh)
          category: { id: 'cat1', nm: 'Partial' } as any,
        },
      });
      const categories = [createCategory('cat1', 'I', 'Salary')];

      const { dailyData } = getEventsForPeriod(
        [event],
        categories,
        'USD',
        'monthly',
        0,
        juneRange,
      );

      expect(dailyData.get('2026-06-10')!.income).toBe(40);
    });

    it('counts events with unknown category type in neither income nor expense, but keeps them in events', () => {
      const event = createItemEvent({
        payOn: noon('2026-06-10'),
        effAmt: 4000,
        item: {
          cat: 'missing-cat',
          category: { id: 'missing-cat', nm: 'No Type' } as any,
        },
      });

      const { dailyData } = getEventsForPeriod(
        [event],
        [], // No categories to fall back to
        'USD',
        'monthly',
        0,
        juneRange,
      );

      const day = dailyData.get('2026-06-10');
      expect(day!.income).toBe(0);
      expect(day!.expense).toBe(0);
      expect(day!.net).toBe(0);
      expect(day!.events).toHaveLength(1);
    });
  });

  describe('aggregatePeriodData', () => {
    it('daily: returns a single bucket for the periodStart day and ignores other days', () => {
      const dailyData = new Map<string, PeriodEventData>([
        makeDayEntry('2026-06-10', 100, 40, 2),
        makeDayEntry('2026-06-11', 999, 999, 5), // Different day: ignored
      ]);

      const result = aggregatePeriodData(
        dailyData,
        noon('2026-06-10'),
        noon('2026-06-11'),
        'daily',
      );

      expect(result).toHaveLength(1);
      expect(result[0].income).toBe(100);
      expect(result[0].expense).toBe(40);
      expect(result[0].net).toBe(60);
      expect(result[0].eventCount).toBe(2);
      expect(result[0].startDate).toEqual(noon('2026-06-10'));
      expect(result[0].endDate).toEqual(noon('2026-06-10'));
    });

    it('daily: returns a zero bucket when the day has no data', () => {
      const result = aggregatePeriodData(
        new Map(),
        noon('2026-06-10'),
        noon('2026-06-11'),
        'daily',
      );

      expect(result).toHaveLength(1);
      expect(result[0].income).toBe(0);
      expect(result[0].expense).toBe(0);
      expect(result[0].eventCount).toBe(0);
    });

    it('weekly: returns one zero-filled bucket per day from periodStart to periodEnd (exclusive)', () => {
      const dailyData = new Map<string, PeriodEventData>([
        makeDayEntry('2026-06-08', 50, 10, 1),
        makeDayEntry('2026-06-12', 0, 25, 2),
      ]);

      const result = aggregatePeriodData(
        dailyData,
        noon('2026-06-07'),
        noon('2026-06-14'),
        'weekly',
      );

      expect(result).toHaveLength(7);
      // Day with income (Jun 8 = index 1)
      expect(result[1].income).toBe(50);
      expect(result[1].expense).toBe(10);
      expect(result[1].net).toBe(40);
      expect(result[1].eventCount).toBe(1);
      // Day with expense (Jun 12 = index 5)
      expect(result[5].expense).toBe(25);
      expect(result[5].eventCount).toBe(2);
      // Empty days are present and zero-filled
      expect(result[0].income).toBe(0);
      expect(result[0].expense).toBe(0);
      expect(result[0].eventCount).toBe(0);
      expect(result[6].eventCount).toBe(0);
    });

    it('payperiod with <= 15 distinct days: returns one row per day with that day values', () => {
      const dailyData = new Map<string, PeriodEventData>([
        makeDayEntry('2026-06-03', 0, 30, 1),
        makeDayEntry('2026-06-01', 100, 0, 1),
        makeDayEntry('2026-06-05', 20, 5, 3),
      ]);

      const result = aggregatePeriodData(
        dailyData,
        noon('2026-06-01'),
        noon('2026-06-15'),
        'payperiod',
      );

      // One row per day with data (no zero-filling), sorted by date
      expect(result).toHaveLength(3);
      expect(result[0].income).toBe(100);
      expect(result[0].startDate).toEqual(noon('2026-06-01'));
      expect(result[1].expense).toBe(30);
      expect(result[2].income).toBe(20);
      expect(result[2].expense).toBe(5);
      expect(result[2].net).toBe(15);
      expect(result[2].eventCount).toBe(3);
    });

    it('payperiod with > 15 distinct days: groups into 7-day weeks from periodStart', () => {
      const periodStart = noon('2026-06-01');
      // 16 distinct days (days 0..15 from periodStart) triggers weekly grouping.
      // Day 0 gets a distinctive 100 income, day 7 gets 200, the rest get 10.
      const entries: Array<[string, PeriodEventData]> = [];
      for (let d = 0; d <= 15; d++) {
        const dateStr = `2026-06-${String(1 + d).padStart(2, '0')}`;
        const income = d === 0 ? 100 : d === 7 ? 200 : 10;
        entries.push(makeDayEntry(dateStr, income, 5, 1));
      }
      const dailyData = new Map<string, PeriodEventData>(entries);

      const result = aggregatePeriodData(
        dailyData,
        periodStart,
        noon('2026-06-17'),
        'payperiod',
      );

      expect(result).toHaveLength(3);
      expect(result.map((r) => r.label)).toEqual([
        'Week 1',
        'Week 2',
        'Week 3',
      ]);

      // Day 0 lands in Week 1: 100 + 6 * 10 = 160
      expect(result[0].income).toBe(160);
      expect(result[0].expense).toBe(35);
      expect(result[0].eventCount).toBe(7);
      expect(result[0].startDate).toEqual(noon('2026-06-01'));
      expect(result[0].endDate).toEqual(noon('2026-06-07'));

      // Day 7 lands in Week 2: 200 + 6 * 10 = 260
      expect(result[1].income).toBe(260);
      expect(result[1].eventCount).toBe(7);
      expect(result[1].startDate).toEqual(noon('2026-06-08'));

      // Days 14 and 15 land in Week 3
      expect(result[2].income).toBe(20);
      expect(result[2].expense).toBe(10);
      expect(result[2].eventCount).toBe(2);
    });

    it('monthly: returns weekly buckets with the last bucket end clamped to periodEnd - 1 day', () => {
      const dailyData = new Map<string, PeriodEventData>([
        makeDayEntry('2026-06-02', 100, 0, 1), // Week 1
        makeDayEntry('2026-06-30', 0, 75, 2), // Last (clamped) week
      ]);

      const result = aggregatePeriodData(
        dailyData,
        noon('2026-06-01'),
        noon('2026-07-01'),
        'monthly',
      );

      // June 2026: weeks start Jun 1, 8, 15, 22, 29
      expect(result).toHaveLength(5);

      expect(result[0].income).toBe(100);
      expect(result[0].eventCount).toBe(1);
      expect(result[0].startDate).toEqual(noon('2026-06-01'));
      expect(result[0].endDate).toEqual(noon('2026-06-07'));

      // Zero weeks are present
      expect(result[1].income).toBe(0);
      expect(result[1].expense).toBe(0);
      expect(result[1].eventCount).toBe(0);

      // Last week: Jun 29 start, end clamped from Jul 5 to Jun 30
      expect(result[4].startDate).toEqual(noon('2026-06-29'));
      expect(result[4].endDate).toEqual(noon('2026-06-30'));
      expect(result[4].expense).toBe(75);
      expect(result[4].eventCount).toBe(2);
    });

    it('quarterly: returns zero-filled weekly buckets across the quarter', () => {
      const dailyData = new Map<string, PeriodEventData>([
        makeDayEntry('2026-05-13', 0, 60, 1), // 6 full weeks after Apr 1
      ]);

      const result = aggregatePeriodData(
        dailyData,
        noon('2026-04-01'),
        noon('2026-07-01'),
        'quarterly',
      );

      // Q2 2026 is exactly 91 days = 13 weeks
      expect(result).toHaveLength(13);

      // May 13 is in the week starting May 13 (Apr 1 + 42 days = May 13)
      const targetWeek = result.find(
        (w) => w.startDate.getTime() === noon('2026-05-13').getTime(),
      );
      expect(targetWeek).toBeDefined();
      expect(targetWeek!.expense).toBe(60);
      expect(targetWeek!.eventCount).toBe(1);

      // Every other week is present and zero-filled
      const zeroWeeks = result.filter((w) => w !== targetWeek);
      expect(zeroWeeks).toHaveLength(12);
      zeroWeeks.forEach((w) => {
        expect(w.income).toBe(0);
        expect(w.expense).toBe(0);
        expect(w.eventCount).toBe(0);
      });
    });

    it('yearly: returns 12 monthly buckets with events summed into the right month', () => {
      const dailyData = new Map<string, PeriodEventData>([
        makeDayEntry('2026-03-15', 500, 200, 4),
        makeDayEntry('2026-03-20', 100, 0, 1),
        makeDayEntry('2026-11-05', 0, 80, 2),
      ]);

      const result = aggregatePeriodData(
        dailyData,
        noon('2026-01-01'),
        noon('2027-01-01'),
        'yearly',
      );

      expect(result).toHaveLength(12);
      expect(result.map((m) => m.label)).toEqual([
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec',
      ]);

      // March accumulates both March entries
      expect(result[2].income).toBe(600);
      expect(result[2].expense).toBe(200);
      expect(result[2].net).toBe(400);
      expect(result[2].eventCount).toBe(5);

      // November
      expect(result[10].expense).toBe(80);
      expect(result[10].eventCount).toBe(2);

      // Zero months present
      expect(result[0].income).toBe(0);
      expect(result[0].eventCount).toBe(0);
      expect(result[11].eventCount).toBe(0);
    });

    it('returns [] for an unknown period type', () => {
      const dailyData = new Map<string, PeriodEventData>([
        makeDayEntry('2026-06-10', 100, 0, 1),
      ]);

      const result = aggregatePeriodData(
        dailyData,
        noon('2026-06-01'),
        noon('2026-07-01'),
        'bogus' as PeriodType,
      );

      expect(result).toEqual([]);
    });
  });

  describe('getPeriodDisplayName', () => {
    const start = noon('2026-06-01');
    const end = noon('2026-07-01');

    it('returns relative names for the current period', () => {
      expect(getPeriodDisplayName('daily', start, end, true)).toBe('today');
      expect(getPeriodDisplayName('weekly', start, end, true)).toBe(
        'this week',
      );
      expect(getPeriodDisplayName('payperiod', start, end, true)).toBe(
        'this pay period',
      );
      expect(getPeriodDisplayName('monthly', start, end, true)).toBe(
        'this month',
      );
      expect(getPeriodDisplayName('quarterly', start, end, true)).toBe(
        'this quarter',
      );
      expect(getPeriodDisplayName('yearly', start, end, true)).toBe(
        'this year',
      );
    });

    it('returns formatted dates for non-current periods', () => {
      expect(
        getPeriodDisplayName('daily', noon('2026-03-10'), end, false),
      ).toBe('Mar 10, 2026');
      expect(
        getPeriodDisplayName('weekly', noon('2026-03-08'), end, false),
      ).toBe('week of Mar 8');
      expect(getPeriodDisplayName('monthly', start, end, false)).toBe(
        'June 2026',
      );
      expect(
        getPeriodDisplayName('quarterly', noon('2026-04-01'), end, false),
      ).toBe('Q2 2026');
      expect(
        getPeriodDisplayName('yearly', noon('2026-01-01'), end, false),
      ).toBe('2026');
    });

    it('payperiod non-current: shows the last included day (exclusive end minus 1 day)', () => {
      // endDate is exclusive under the noon convention, so a period from
      // Jun 1 noon to Jun 15 noon covers Jun 1 through Jun 14 and must
      // render as "Jun 1 - Jun 14" (same rule as formatDateRange)
      expect(
        getPeriodDisplayName(
          'payperiod',
          noon('2026-06-01'),
          noon('2026-06-15'),
          false,
        ),
      ).toBe('Jun 1 - Jun 14');
    });

    it('returns "this period" for an unknown period type', () => {
      expect(
        getPeriodDisplayName('bogus' as PeriodType, start, end, false),
      ).toBe('this period');
    });
  });

  describe('getUpcomingBills', () => {
    // getUpcomingBills always calls new Date() internally, so pin the clock.
    // System time: 2026-06-10 noon local. Monthly period at offset 0 spans
    // 2026-06-01 noon to 2026-07-01 noon (computed by getDateRangeForPeriod).
    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 5, 10, 12, 0, 0));
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('includes only expenses: income and transfers are filtered out', () => {
      const events = [
        createTypedEvent('E', 1000, noon('2026-06-15'), { nm: 'Rent' }),
        createTypedEvent('I', 2000, noon('2026-06-15'), { nm: 'Salary' }),
        createTypedEvent('T', 3000, noon('2026-06-15'), { nm: 'Move money' }),
      ];

      const { bills } = getUpcomingBills(events, [], 'USD', 'monthly', 0);

      expect(bills).toHaveLength(1);
      expect(bills[0].name).toBe('Rent');
    });

    it('excludes Resolved and Deleted events', () => {
      const events = [
        createTypedEvent('E', 1000, noon('2026-06-15'), {
          nm: 'Resolved bill',
          sts: FlowEventStatus.Resolved,
        }),
        createTypedEvent('E', 1000, noon('2026-06-15'), {
          nm: 'Deleted bill',
          sts: FlowEventStatus.Deleted,
        }),
        createTypedEvent('E', 1000, noon('2026-06-15'), {
          nm: 'Scheduled bill',
          sts: FlowEventStatus.Scheduled,
        }),
      ];

      const { bills } = getUpcomingBills(events, [], 'USD', 'monthly', 0);

      expect(bills).toHaveLength(1);
      expect(bills[0].name).toBe('Scheduled bill');
    });

    it('excludes expenses outside the period that are not overdue', () => {
      const events = [
        createTypedEvent('E', 1000, noon('2026-07-15'), { nm: 'Next month' }),
        createTypedEvent('E', 1000, noon('2026-06-20'), { nm: 'This month' }),
      ];

      const { bills } = getUpcomingBills(events, [], 'USD', 'monthly', 0);

      expect(bills).toHaveLength(1);
      expect(bills[0].name).toBe('This month');
    });

    it('amount = Math.abs(effAmt) converted to major units', () => {
      const events = [
        createTypedEvent('E', -2599, noon('2026-06-15'), { nm: 'Negative' }),
      ];

      const { bills } = getUpcomingBills(events, [], 'USD', 'monthly', 0);

      expect(bills[0].amount).toBe(25.99);
    });

    it('includes overdue bills (offset 0) with urgency overdue and negative daysUntil, even before the period start', () => {
      const events = [
        createTypedEvent('E', 1000, noon('2026-06-05'), {
          nm: 'Overdue in period',
        }),
        createTypedEvent('E', 2000, noon('2026-05-20'), {
          nm: 'Overdue before period',
        }),
      ];

      const { bills } = getUpcomingBills(events, [], 'USD', 'monthly', 0);

      expect(bills).toHaveLength(2);
      const inPeriod = bills.find((b) => b.name === 'Overdue in period')!;
      const beforePeriod = bills.find(
        (b) => b.name === 'Overdue before period',
      )!;

      expect(inPeriod.urgency).toBe('overdue');
      expect(inPeriod.daysUntil).toBe(-5);
      expect(beforePeriod.urgency).toBe('overdue');
      expect(beforePeriod.daysUntil).toBe(-21);
    });

    it('assigns urgency tiers: <= 3 days critical, <= 7 warning, else normal', () => {
      const events = [
        createTypedEvent('E', 1000, noon('2026-06-10'), { nm: 'Due today' }), // 0 days
        createTypedEvent('E', 1000, noon('2026-06-13'), { nm: 'In 3 days' }),
        createTypedEvent('E', 1000, noon('2026-06-17'), { nm: 'In 7 days' }),
        createTypedEvent('E', 1000, noon('2026-06-18'), { nm: 'In 8 days' }),
      ];

      const { bills } = getUpcomingBills(events, [], 'USD', 'monthly', 0);

      const byName = new Map(bills.map((b) => [b.name, b]));
      expect(byName.get('Due today')!.urgency).toBe('critical');
      expect(byName.get('Due today')!.daysUntil).toBe(0);
      expect(byName.get('In 3 days')!.urgency).toBe('critical');
      expect(byName.get('In 7 days')!.urgency).toBe('warning');
      expect(byName.get('In 8 days')!.urgency).toBe('normal');
      expect(byName.get('In 8 days')!.daysUntil).toBe(8);
    });

    it('sorts bills ascending by event date', () => {
      const events = [
        createTypedEvent('E', 1000, noon('2026-06-25'), { nm: 'Late' }),
        createTypedEvent('E', 1000, noon('2026-06-05'), { nm: 'Overdue' }),
        createTypedEvent('E', 1000, noon('2026-06-15'), { nm: 'Mid' }),
      ];

      const { bills } = getUpcomingBills(events, [], 'USD', 'monthly', 0);

      expect(bills.map((b) => b.name)).toEqual(['Overdue', 'Mid', 'Late']);
    });

    it('computes summary: totalAmount, criticalCount, avgBill, largestBill', () => {
      const events = [
        createTypedEvent('E', 1000, noon('2026-06-11'), { nm: 'A' }), // 1 day: critical
        createTypedEvent('E', 2000, noon('2026-06-12'), { nm: 'B' }), // 2 days: critical
        createTypedEvent('E', 3000, noon('2026-06-20'), { nm: 'C' }), // 10 days: normal
      ];

      const { summary } = getUpcomingBills(events, [], 'USD', 'monthly', 0);

      expect(summary.totalAmount).toBe(60);
      expect(summary.criticalCount).toBe(2);
      expect(summary.avgBill).toBe(20);
      expect(summary.largestBill).toBe(30);
    });

    it('returns zeroed summary and empty bills for empty input', () => {
      const { bills, summary } = getUpcomingBills([], [], 'USD', 'monthly', 0);

      expect(bills).toEqual([]);
      expect(summary.totalAmount).toBe(0);
      expect(summary.criticalCount).toBe(0);
      expect(summary.avgBill).toBe(0);
      expect(summary.largestBill).toBe(0);
    });
  });
});
