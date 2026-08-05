import { describe, it, expect, vi } from 'vitest';
import {
  getDateRangeForPeriod,
  canNavigateToPreviousPeriod,
  canNavigateToNextPeriod,
  formatDateRange,
  filterEventsByPeriod,
} from './chartUtils';
import type {
  FlowEvent,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, TimeUnit } from '@my-eb-app/shared';

// Helper to create a minimal FlowEvent for testing
function createItemEvent(
  overrides: Partial<FlowEvent> & { item?: Partial<FlowEvent['item']> } = {},
): FlowEvent {
  return {
    header: false,
    id: 'event-1',
    index: 0,
    schId: 'sch1',
    pos: overrides.pos ?? 0,
    nm: 'Test Event',
    displayName: 'Test Event',
    sort: 0,
    amt: 100,
    effAmt: 100,
    remAmt: 100,
    actAmt: 100,
    txTotal: 0,
    sts: overrides.sts ?? FlowEventStatus.Scheduled,
    stsFormatted: 'Scheduled',
    dueOn: DateUtils.toDateAtNoon('2025-09-01'),
    payOn: overrides.payOn ?? DateUtils.toDateAtNoon('2025-09-01'),
    adj: 0,
    totals: [],
    schedule: overrides.schedule ?? ({} as any),
    ...overrides,
    item: {
      id: 'item1',
      nm: 'Test Item',
      cat: 'cat1',
      bgt: 'budget1',
      category: {
        id: 'cat1',
        nm: 'Test Category',
        typ: 'E',
        bgt: '',
        upd: new Date().toISOString(),
      } as Category,
      ...overrides.item,
    } as any,
  };
}

// Helper to create income event
function createIncomeEvent(
  dateString: string, // YYYY-MM-DD format
  overrides: Partial<FlowEvent> = {},
): FlowEvent {
  const payOn = DateUtils.toDateAtNoon(dateString);
  return createItemEvent({
    ...overrides,
    payOn,
    dueOn: payOn,
    item: {
      id: overrides.item?.id ?? 'income-item',
      category: {
        id: 'income-cat',
        nm: 'Income',
        typ: 'I',
        bgt: '',
        upd: '',
      } as Category,
      cat: 'income-cat',
      ...overrides.item,
    },
  });
}

// Helper to create expense event
function createExpenseEvent(
  dateString: string, // YYYY-MM-DD format
  overrides: Partial<FlowEvent> = {},
): FlowEvent {
  const payOn = DateUtils.toDateAtNoon(dateString);
  return createItemEvent({
    ...overrides,
    payOn,
    dueOn: payOn,
    item: {
      id: overrides.item?.id ?? 'expense-item',
      category: {
        id: 'expense-cat',
        nm: 'Expense',
        typ: 'E',
        bgt: '',
        upd: '',
      } as Category,
      cat: 'expense-cat',
      ...overrides.item,
    },
  });
}

const incomeCategory: Category = {
  id: 'income-cat',
  nm: 'Income',
  typ: 'I',
  bgt: '',
  upd: '',
  sort: 0,
};

const expenseCategory: Category = {
  id: 'expense-cat',
  nm: 'Expense',
  typ: 'E',
  bgt: '',
  upd: '',
  sort: 0,
};

const categories = [incomeCategory, expenseCategory];

describe('chartUtils', () => {
  describe('getDateRangeForPeriod - payperiod', () => {
    describe('basic pay period calculation', () => {
      it('should return period containing today when today is between income dates', () => {
        const today = DateUtils.toDateAtNoon('2025-02-01');
        const events = [
          createIncomeEvent('2025-01-15', {
            item: { id: 'income-1' },
            pos: 1,
          }),
          createIncomeEvent('2025-01-29', {
            item: { id: 'income-2' },
            pos: 2,
          }),
          createIncomeEvent('2025-02-12', {
            item: { id: 'income-3' },
            pos: 3,
          }),
        ];

        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          events,
          categories,
          0,
        );

        // Today (Feb 1) is in the period starting Jan 29
        expect(startDate).toEqual(DateUtils.toDateAtNoon('2025-01-29'));
        expect(endDate).toEqual(DateUtils.toDateAtNoon('2025-02-12'));
      });

      it('should exclude deleted income events from period boundaries', () => {
        const today = DateUtils.toDateAtNoon('2025-02-01');

        // Income on Jan 29 is marked as deleted
        const deletedIncomeEvent = createIncomeEvent('2025-01-29', {
          item: { id: 'deleted-income' },
          pos: 2,
          sts: FlowEventStatus.Deleted, // Deleted status
        });

        const events = [
          createIncomeEvent('2025-01-15', {
            item: { id: 'income-1' },
            pos: 1,
          }),
          deletedIncomeEvent, // Should be excluded from pay period calc
          createIncomeEvent('2025-02-12', {
            item: { id: 'income-3' },
            pos: 3,
          }),
        ];

        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          events,
          categories,
          0,
        );

        // Jan 29 should NOT be a boundary since it's deleted
        // Period should be Jan 15 - Feb 12
        expect(startDate).toEqual(DateUtils.toDateAtNoon('2025-01-15'));
        expect(endDate).toEqual(DateUtils.toDateAtNoon('2025-02-12'));
      });

      it('should exclude income events where schedule.del includes the position', () => {
        const today = DateUtils.toDateAtNoon('2025-02-01');

        // Income on Jan 29 has position deleted in schedule
        const deletedViaSchedule = createIncomeEvent('2025-01-29', {
          item: { id: 'income-with-del' },
          pos: 2,
          schedule: {
            startPos: 1,
            del: [2], // Raw position 2 is deleted
          } as any,
        });

        const events = [
          createIncomeEvent('2025-01-15', {
            item: { id: 'income-1' },
            pos: 1,
          }),
          deletedViaSchedule,
          createIncomeEvent('2025-02-12', {
            item: { id: 'income-3' },
            pos: 3,
          }),
        ];

        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          events,
          categories,
          0,
        );

        // Jan 29 should NOT be a boundary
        expect(startDate).toEqual(DateUtils.toDateAtNoon('2025-01-15'));
        expect(endDate).toEqual(DateUtils.toDateAtNoon('2025-02-12'));
      });
    });

    describe('synthetic period - today before first income', () => {
      it('should create synthetic period starting from today when no events before first income', () => {
        // Today is Jan 19, first income is Feb 12
        const today = DateUtils.toDateAtNoon('2025-01-19');
        const events = [
          createIncomeEvent('2025-02-12', {
            item: { id: 'income-1' },
            pos: 1,
          }),
          createIncomeEvent('2025-02-26', {
            item: { id: 'income-2' },
            pos: 2,
          }),
        ];

        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          events,
          categories,
          0,
        );

        // Synthetic period: today (Jan 19) to first income (Feb 12)
        expect(startDate).toEqual(DateUtils.toDateAtNoon('2025-01-19'));
        expect(endDate).toEqual(DateUtils.toDateAtNoon('2025-02-12'));
      });

      it('should create synthetic period starting from earliest event when events exist before first income', () => {
        // Today is Jan 19, first income is Feb 12, but there's an expense on Jan 15
        const today = DateUtils.toDateAtNoon('2025-01-19');
        const events = [
          createExpenseEvent('2025-01-15', {
            item: { id: 'expense-1' },
            pos: 1,
          }), // Event before first income
          createIncomeEvent('2025-02-12', {
            item: { id: 'income-1' },
            pos: 1,
          }),
        ];

        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          events,
          categories,
          0,
        );

        // Synthetic period: earliest event (Jan 15) to first income (Feb 12)
        expect(startDate).toEqual(DateUtils.toDateAtNoon('2025-01-15'));
        expect(endDate).toEqual(DateUtils.toDateAtNoon('2025-02-12'));
      });

      it('should use today as start when earliest event is after today', () => {
        // Today is Jan 19, earliest event is Jan 25 (after today), first income is Feb 12
        const today = DateUtils.toDateAtNoon('2025-01-19');
        const events = [
          createExpenseEvent('2025-01-25', {
            item: { id: 'expense-1' },
            pos: 1,
          }),
          createIncomeEvent('2025-02-12', {
            item: { id: 'income-1' },
            pos: 1,
          }),
        ];

        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          events,
          categories,
          0,
        );

        // Synthetic period: today (Jan 19) to first income (Feb 12)
        // Even though there's an expense on Jan 25, today is earlier
        expect(startDate).toEqual(DateUtils.toDateAtNoon('2025-01-19'));
        expect(endDate).toEqual(DateUtils.toDateAtNoon('2025-02-12'));
      });

      it('should NOT go backwards past synthetic period (offset <= -1 stays in synthetic)', () => {
        const today = DateUtils.toDateAtNoon('2025-01-19');
        const events = [
          createIncomeEvent('2025-02-12', {
            item: { id: 'income-1' },
            pos: 1,
          }),
        ];

        // Current synthetic period at offset 0
        const { startDate: currentStart, endDate: currentEnd } =
          getDateRangeForPeriod('payperiod', today, events, categories, 0);

        // Try to go back from synthetic period (offset -1)
        const { startDate: prevStart, endDate: prevEnd } =
          getDateRangeForPeriod(
            'payperiod',
            today,
            events,
            categories,
            -1, // Try to go back
          );

        // Should stay in synthetic period (same as offset 0)
        expect(prevStart).toEqual(currentStart);
        expect(prevEnd).toEqual(currentEnd);
      });

      it('should navigate forward from synthetic period to first real period', () => {
        const today = DateUtils.toDateAtNoon('2025-01-19');
        const events = [
          createIncomeEvent('2025-02-12', {
            item: { id: 'income-1' },
            pos: 1,
          }),
          createIncomeEvent('2025-02-26', {
            item: { id: 'income-2' },
            pos: 2,
          }),
        ];

        // Navigate forward from synthetic (offset +1)
        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          events,
          categories,
          1, // Go forward
        );

        // Should be in first real period
        expect(startDate).toEqual(DateUtils.toDateAtNoon('2025-02-12'));
        expect(endDate).toEqual(DateUtils.toDateAtNoon('2025-02-26'));
      });
    });

    describe('edge cases', () => {
      it('should default to monthly periods when no income events', () => {
        const today = DateUtils.toDateAtNoon('2025-01-19');
        const events = [
          createExpenseEvent('2025-01-15', {
            item: { id: 'expense-1' },
            pos: 1,
          }),
        ];

        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          events,
          categories,
          0,
        );

        // With no income, defaults to 30-day periods
        // Start: today (Jan 19), End: today + 30
        expect(startDate).toEqual(today);
        // End is approximately 30 days later
        const diffDays = Math.round(
          (endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000),
        );
        expect(diffDays).toBe(30);
      });

      it('should handle single income event (uses default period length)', () => {
        const today = DateUtils.toDateAtNoon('2025-02-15');
        const events = [
          createIncomeEvent('2025-02-12', {
            item: { id: 'income-1' },
            pos: 1,
          }),
        ];

        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          events,
          categories,
          0,
        );

        // With single income, period starts at income and ends ~30 days later
        expect(startDate).toEqual(DateUtils.toDateAtNoon('2025-02-12'));
        const diffDays = Math.round(
          (endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000),
        );
        expect(diffDays).toBe(30); // Default when only 1 income
      });

      it('should return 30-day periods without events or categories', () => {
        const today = DateUtils.toDateAtNoon('2025-01-19');

        const { startDate, endDate } = getDateRangeForPeriod(
          'payperiod',
          today,
          undefined, // No events
          undefined, // No categories
          0,
        );

        // Falls back to 30-day periods
        expect(startDate).toEqual(today);
        const diffDays = Math.round(
          (endDate.getTime() - startDate.getTime()) / (24 * 60 * 60 * 1000),
        );
        expect(diffDays).toBe(30);
      });
    });
  });

  describe('canNavigateToPreviousPeriod', () => {
    it('should return false when current and previous period have same start date (at boundary)', () => {
      // When in synthetic period, going back should return same period
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-01-19T12:00:00'));

      const events = [
        createIncomeEvent('2025-02-12', {
          item: { id: 'income-1' },
          pos: 1,
        }),
      ];

      const canNavigate = canNavigateToPreviousPeriod(
        events,
        'payperiod',
        0, // At current period (synthetic)
        categories,
      );

      // Should NOT be able to navigate back from synthetic period
      expect(canNavigate).toBe(false);

      vi.useRealTimers();
    });

    it('should return true when previous period has different start date', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-02-05T12:00:00')); // In period starting Jan 29

      const events = [
        createIncomeEvent('2025-01-15', {
          item: { id: 'income-1' },
          pos: 1,
        }),
        createIncomeEvent('2025-01-29', {
          item: { id: 'income-2' },
          pos: 2,
        }),
        createIncomeEvent('2025-02-12', {
          item: { id: 'income-3' },
          pos: 3,
        }),
      ];

      const canNavigate = canNavigateToPreviousPeriod(
        events,
        'payperiod',
        0,
        categories,
      );

      // Should be able to navigate back to period starting Jan 15
      expect(canNavigate).toBe(true);

      vi.useRealTimers();
    });

    it('should check for data in previous period when dataEvents provided', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-02-05T12:00:00'));

      // Events for period calculation
      const periodEvents = [
        createIncomeEvent('2025-01-15', {
          item: { id: 'income-1' },
          pos: 1,
        }),
        createIncomeEvent('2025-01-29', {
          item: { id: 'income-2' },
          pos: 2,
        }),
        createIncomeEvent('2025-02-12', {
          item: { id: 'income-3' },
          pos: 3,
        }),
      ];

      // Data events (actual events to check for data)
      // Only has data in current period, not in previous
      const dataEvents = [
        createExpenseEvent('2025-02-01', {
          item: { id: 'expense-1' },
        }),
      ];

      const canNavigate = canNavigateToPreviousPeriod(
        periodEvents,
        'payperiod',
        0,
        categories,
        {},
        dataEvents, // Pass data events
      );

      // Should be false because there's no data in previous period (Jan 15-29)
      expect(canNavigate).toBe(false);

      vi.useRealTimers();
    });

    it('should return true when there is data in previous period', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-02-05T12:00:00'));

      const periodEvents = [
        createIncomeEvent('2025-01-15', {
          item: { id: 'income-1' },
          pos: 1,
        }),
        createIncomeEvent('2025-01-29', {
          item: { id: 'income-2' },
          pos: 2,
        }),
        createIncomeEvent('2025-02-12', {
          item: { id: 'income-3' },
          pos: 3,
        }),
      ];

      // Data events with data in previous period
      const dataEvents = [
        createExpenseEvent('2025-01-20', {
          item: { id: 'expense-prev' },
        }), // In previous period (Jan 15-29)
        createExpenseEvent('2025-02-01', {
          item: { id: 'expense-curr' },
        }), // In current period
      ];

      const canNavigate = canNavigateToPreviousPeriod(
        periodEvents,
        'payperiod',
        0,
        categories,
        {},
        dataEvents,
      );

      // Should be true because there IS data in previous period
      expect(canNavigate).toBe(true);

      vi.useRealTimers();
    });

    it('should allow navigation without dataEvents check (original behavior)', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-02-05T12:00:00'));

      const periodEvents = [
        createIncomeEvent('2025-01-15', {
          item: { id: 'income-1' },
          pos: 1,
        }),
        createIncomeEvent('2025-01-29', {
          item: { id: 'income-2' },
          pos: 2,
        }),
        createIncomeEvent('2025-02-12', {
          item: { id: 'income-3' },
          pos: 3,
        }),
      ];

      // No dataEvents provided
      const canNavigate = canNavigateToPreviousPeriod(
        periodEvents,
        'payperiod',
        0,
        categories,
        // No options
        // No dataEvents
      );

      // Should be true (doesn't check for data)
      expect(canNavigate).toBe(true);

      vi.useRealTimers();
    });

    describe('with earliestHistoryDate parameter', () => {
      it('should not allow navigation before earliestHistoryDate', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2025-06-15T12:00:00'));

        const events = [
          createExpenseEvent('2025-06-10', { item: { id: 'expense-1' } }),
        ];

        // History only goes back to March 2025
        const earliestHistoryDate = DateUtils.toDateAtNoon('2025-03-01');

        // Try to navigate to February (before history exists)
        const canNavigate = canNavigateToPreviousPeriod(
          events,
          'monthly',
          -3, // March is offset -3 from June
          categories,
          {},
          undefined,
          undefined,
          earliestHistoryDate,
        );

        // Should NOT be able to navigate to February (before March history)
        expect(canNavigate).toBe(false);

        vi.useRealTimers();
      });

      it('should allow navigation when within earliestHistoryDate bounds', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2025-06-15T12:00:00'));

        const events = [
          createExpenseEvent('2025-06-10', { item: { id: 'expense-1' } }),
        ];

        // History goes back to January 2025
        const earliestHistoryDate = DateUtils.toDateAtNoon('2025-01-15');

        // Try to navigate to March (within history bounds)
        const canNavigate = canNavigateToPreviousPeriod(
          events,
          'monthly',
          -2, // April is offset -2, checking if we can go to March
          categories,
          {},
          undefined,
          undefined,
          earliestHistoryDate,
        );

        // Should be able to navigate to March (after January history)
        expect(canNavigate).toBe(true);

        vi.useRealTimers();
      });

      it('should use scheduled events when earliestHistoryDate is null (no history)', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2025-06-15T12:00:00'));

        // Scheduled event in April
        const events = [
          createExpenseEvent('2025-04-10', { item: { id: 'expense-april' } }),
          createExpenseEvent('2025-06-10', { item: { id: 'expense-june' } }),
        ];

        // No history exists (null)
        const earliestHistoryDate = null;

        // Try to navigate to April (where scheduled event exists)
        const canNavigate = canNavigateToPreviousPeriod(
          events,
          'monthly',
          -1, // May is offset -1, checking if we can go to April
          categories,
          {},
          undefined,
          undefined,
          earliestHistoryDate,
        );

        // Should be able to navigate because there's a scheduled event in April
        expect(canNavigate).toBe(true);

        vi.useRealTimers();
      });

      it('should not allow navigation when no history and no scheduled events in period', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2025-06-15T12:00:00'));

        // Only scheduled event in June
        const events = [
          createExpenseEvent('2025-06-10', { item: { id: 'expense-june' } }),
        ];

        // No history exists (null)
        const earliestHistoryDate = null;

        // Try to navigate to April (no data there)
        const canNavigate = canNavigateToPreviousPeriod(
          events,
          'monthly',
          -1, // May is offset -1, checking if we can go to April
          categories,
          {},
          undefined,
          undefined,
          earliestHistoryDate,
        );

        // Should NOT be able to navigate - no data in April
        expect(canNavigate).toBe(false);

        vi.useRealTimers();
      });

      it('should use earliest of scheduled events or history date', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2025-06-15T12:00:00'));

        // Scheduled event in February (earlier than history)
        const events = [
          createExpenseEvent('2025-02-10', { item: { id: 'expense-feb' } }),
          createExpenseEvent('2025-06-10', { item: { id: 'expense-june' } }),
        ];

        // History starts in April (later than scheduled event)
        const earliestHistoryDate = DateUtils.toDateAtNoon('2025-04-01');

        // Try to navigate to February (where scheduled event exists)
        const canNavigate = canNavigateToPreviousPeriod(
          events,
          'monthly',
          -3, // March is offset -3, checking if we can go to February
          categories,
          {},
          undefined,
          undefined,
          earliestHistoryDate,
        );

        // Should be able to navigate because scheduled event is in February
        expect(canNavigate).toBe(true);

        vi.useRealTimers();
      });
    });

    describe('5-year limit', () => {
      it('should not allow navigation beyond 5 years from Jan 1 of current year', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2025-06-15T12:00:00'));

        const events = [
          createExpenseEvent('2025-06-10', { item: { id: 'expense-1' } }),
        ];

        // History goes back very far (10 years)
        const earliestHistoryDate = DateUtils.toDateAtNoon('2015-01-01');

        // Try to navigate to 2019 (more than 5 years before 2025)
        // 5 years before Jan 1, 2025 = Jan 1, 2020
        const canNavigate = canNavigateToPreviousPeriod(
          events,
          'yearly',
          -6, // 2019 is 6 years before 2025
          categories,
          {},
          undefined,
          undefined,
          earliestHistoryDate,
        );

        // Should NOT be able to navigate beyond 5-year limit
        expect(canNavigate).toBe(false);

        vi.useRealTimers();
      });

      it('should allow navigation within 5-year limit', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2025-06-15T12:00:00'));

        const events = [
          createExpenseEvent('2025-06-10', { item: { id: 'expense-1' } }),
        ];

        // History goes back to 2021
        const earliestHistoryDate = DateUtils.toDateAtNoon('2021-01-01');

        // Try to navigate to 2021 (within 5 years of 2025)
        const canNavigate = canNavigateToPreviousPeriod(
          events,
          'yearly',
          -3, // 2022 is offset -3, checking if we can go to 2021
          categories,
          {},
          undefined,
          undefined,
          earliestHistoryDate,
        );

        // Should be able to navigate (2021 is within 5 years of 2025)
        expect(canNavigate).toBe(true);

        vi.useRealTimers();
      });

      it('should enforce 5-year limit even with extensive history', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2025-06-15T12:00:00'));

        // Events spanning many years
        const events = [
          createExpenseEvent('2018-06-10', { item: { id: 'expense-2018' } }),
          createExpenseEvent('2025-06-10', { item: { id: 'expense-2025' } }),
        ];

        // History also goes back far
        const earliestHistoryDate = DateUtils.toDateAtNoon('2018-01-01');

        // Try to navigate to 2019 (beyond 5-year limit from Jan 1, 2025)
        const canNavigate = canNavigateToPreviousPeriod(
          events,
          'yearly',
          -6,
          categories,
          {},
          undefined,
          undefined,
          earliestHistoryDate,
        );

        // Should NOT allow - 5-year limit takes precedence
        expect(canNavigate).toBe(false);

        vi.useRealTimers();
      });
    });
  });

  describe('canNavigateToNextPeriod', () => {
    it('should return true when there are events in future periods', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-02-05T12:00:00'));

      const events = [
        createIncomeEvent('2025-01-29', {
          item: { id: 'income-1' },
          pos: 1,
        }),
        createIncomeEvent('2025-02-12', {
          item: { id: 'income-2' },
          pos: 2,
        }),
        createExpenseEvent('2025-02-15', {
          item: { id: 'expense-1' },
          pos: 1,
        }),
      ];

      const canNavigate = canNavigateToNextPeriod(
        events,
        'payperiod',
        0,
        categories,
      );

      expect(canNavigate).toBe(true);

      vi.useRealTimers();
    });

    it('should exclude deleted events when checking for future data', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-02-05T12:00:00'));

      // Only future event is deleted - but there's still income-2 which is valid
      const events = [
        createIncomeEvent('2025-01-29', {
          item: { id: 'income-1' },
          pos: 1,
        }),
        createIncomeEvent('2025-02-12', {
          item: { id: 'income-2' },
          pos: 2,
          // This income event is NOT deleted
        }),
      ];

      const canNavigate = canNavigateToNextPeriod(
        events,
        'payperiod',
        0,
        categories,
      );

      // income-2 is in the next period (Feb 12+) and is not deleted
      expect(canNavigate).toBe(true);

      vi.useRealTimers();
    });

    it('should return false when only future events are deleted (no valid future data)', () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2025-02-25T12:00:00')); // After Feb 12, in "last" period

      // Set up a scenario where we're at the last known period and beyond
      // All events after the current position are deleted
      const events = [
        createIncomeEvent('2025-01-29', {
          item: { id: 'income-1' },
          pos: 1,
        }),
        createIncomeEvent('2025-02-12', {
          item: { id: 'income-2' },
          pos: 2,
        }),
        // This expense is in the future but deleted
        createExpenseEvent('2025-03-15', {
          item: { id: 'expense-future' },
          pos: 1,
          sts: FlowEventStatus.Deleted,
        }),
      ];

      // At offset 1, we're looking at the period after Feb 12
      const canNavigate = canNavigateToNextPeriod(
        events,
        'payperiod',
        1, // Already at offset 1, checking if we can go to offset 2
        categories,
      );

      // The only event beyond the next period boundary is deleted
      expect(canNavigate).toBe(false);

      vi.useRealTimers();
    });
  });

  describe('formatDateRange', () => {
    it('should format full year correctly', () => {
      // Use YYYY-MM-DD strings to avoid timezone issues
      const start = DateUtils.toDateAtNoon('2025-01-01');
      const end = DateUtils.toDateAtNoon('2026-01-01');

      const result = formatDateRange(start, end);

      expect(result).toBe('2025');
    });

    it('should format quarter correctly', () => {
      const start = DateUtils.toDateAtNoon('2025-10-01');
      const end = DateUtils.toDateAtNoon('2026-01-01');

      const result = formatDateRange(start, end);

      expect(result).toBe('Q4 2025');
    });

    it('should format month correctly', () => {
      const start = DateUtils.toDateAtNoon('2025-09-01');
      const end = DateUtils.toDateAtNoon('2025-10-01');

      const result = formatDateRange(start, end);

      expect(result).toBe('Sep 2025');
    });

    it('should format date range with compact notation', () => {
      const start = DateUtils.toDateAtNoon('2025-01-15');
      const end = DateUtils.toDateAtNoon('2025-01-29'); // Exclusive

      const result = formatDateRange(start, end);

      // End date displayed is Jan 28 (exclusive end - 1)
      expect(result).toBe('1/15-1/28/25');
    });

    it('should format single day correctly', () => {
      const start = DateUtils.toDateAtNoon('2025-01-15');
      const end = DateUtils.toDateAtNoon('2025-01-16'); // Next day (exclusive)

      const result = formatDateRange(start, end);

      expect(result).toBe('1/15/25');
    });
  });

  describe('filterEventsByPeriod', () => {
    it('should filter events within the period', () => {
      const events = [
        createExpenseEvent('2025-01-10', { id: 'e1', item: { id: 'item1' } }),
        createExpenseEvent('2025-01-20', { id: 'e2', item: { id: 'item2' } }),
        createExpenseEvent('2025-02-05', { id: 'e3', item: { id: 'item3' } }),
      ];

      const filtered = filterEventsByPeriod(
        events,
        'monthly',
        DateUtils.toDateAtNoon('2025-01-15'),
        categories,
        0, // Current month (January)
      );

      // Should include events from January only
      expect(filtered).toHaveLength(2);
      expect(filtered.map((e) => e.item.id)).toContain('item1');
      expect(filtered.map((e) => e.item.id)).toContain('item2');
    });
  });
});

describe('getDateRangeForPeriod - pre-calculated incomeDates path', () => {
  it('period -1 (before the first income) starts at the earliest scheduled event', () => {
    // Today sits INSIDE the first income period; offset -1 asks for the
    // synthetic period BEFORE the first income (targetIndex < 0).
    const today = DateUtils.toDateAtNoon('2025-02-20');
    const events = [
      createExpenseEvent('2025-01-15', { item: { id: 'expense-1' }, pos: 1 }),
      createIncomeEvent('2025-02-12', { item: { id: 'income-1' }, pos: 1 }),
      createIncomeEvent('2025-02-26', { item: { id: 'income-2' }, pos: 2 }),
    ];
    const incomeDates = [
      DateUtils.toDateAtNoon('2025-02-12'),
      DateUtils.toDateAtNoon('2025-02-26'),
    ];

    const { startDate, endDate } = getDateRangeForPeriod(
      'payperiod',
      today,
      events,
      categories,
      -1,
      incomeDates,
    );

    expect(startDate).toEqual(DateUtils.toDateAtNoon('2025-01-15'));
    expect(endDate).toEqual(DateUtils.toDateAtNoon('2025-02-12'));
  });
});

describe('canNavigateToNextPeriod - deleted events do not count as future data', () => {
  it('ignores Deleted events in the next period but accepts scheduled ones', () => {
    const today = DateUtils.toDateAtNoon(new Date());
    const inNextMonth = DateUtils.addTime(today, 35, TimeUnit.Day);
    const iso = inNextMonth.toISOString().slice(0, 10);

    const deletedOnly = [
      createExpenseEvent(iso, { sts: FlowEventStatus.Deleted }),
    ];
    expect(canNavigateToNextPeriod(deletedOnly, 'monthly', 0)).toBe(false);

    const scheduled = [
      createExpenseEvent(iso, { sts: FlowEventStatus.Scheduled }),
    ];
    expect(canNavigateToNextPeriod(scheduled, 'monthly', 0)).toBe(true);
  });

  it('checkFutureData: false checks strictly WITHIN the next period and skips deleted events', () => {
    // Pin the clock: today + 35 days must land inside the NEXT month, which
    // only holds early in a month (late-month runs drift two months out).
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-10T12:00:00'));
    const today = DateUtils.toDateAtNoon(new Date());
    const iso = DateUtils.addTime(today, 35, TimeUnit.Day)
      .toISOString()
      .slice(0, 10);
    const farFutureIso = DateUtils.addTime(today, 200, TimeUnit.Day)
      .toISOString()
      .slice(0, 10);

    // In the next month, but deleted -> no.
    expect(
      canNavigateToNextPeriod(
        [createExpenseEvent(iso, { sts: FlowEventStatus.Deleted })],
        'monthly',
        0,
        undefined,
        { checkFutureData: false },
      ),
    ).toBe(false);

    // Scheduled but far beyond the next period -> no (within-period check).
    expect(
      canNavigateToNextPeriod(
        [createExpenseEvent(farFutureIso, { sts: FlowEventStatus.Scheduled })],
        'monthly',
        0,
        undefined,
        { checkFutureData: false },
      ),
    ).toBe(false);

    // Scheduled inside the next period -> yes.
    expect(
      canNavigateToNextPeriod(
        [createExpenseEvent(iso, { sts: FlowEventStatus.Scheduled })],
        'monthly',
        0,
        undefined,
        { checkFutureData: false },
      ),
    ).toBe(true);

    vi.useRealTimers();
  });
});
