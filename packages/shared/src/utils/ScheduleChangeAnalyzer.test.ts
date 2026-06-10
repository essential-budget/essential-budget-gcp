import { describe, it, expect } from 'vitest';
import {
  analyzeScheduleChange,
  canDeleteScheduleWithoutWarning,
  getChangesForSchedule,
  hasSignificantScheduleChange,
  type ScheduleChangeAnalysis,
} from './ScheduleChangeAnalyzer';
import type {
  Schedule,
  ScheduleBase,
} from '../schemas/budget-tracker/schedule.schema';
import type { ItemEventChange } from '../schemas/budget-tracker/change.schema';

/**
 * Test helpers for creating consistent test data
 */
function createSchedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    id: 'schedule-1',
    amt: 5000, // $50.00 in cents
    rep: false,
    on: new Date('2025-01-15T12:00:00Z'),
    ...overrides,
  };
}

function createScheduleBase(
  overrides: Partial<ScheduleBase> = {},
): ScheduleBase {
  return {
    amt: 5000,
    rep: false,
    on: new Date('2025-01-15T12:00:00Z'),
    ...overrides,
  };
}

function createChange(
  overrides: Partial<ItemEventChange> = {},
): ItemEventChange {
  return {
    id: 'change-1',
    bgt: 'budget-1',
    itemId: 'item-1',
    schId: 'schedule-1',
    pos: 1,
    upd: new Date().toISOString(),
    ...overrides,
  };
}

function createChangeWithTransactions(
  overrides: Partial<ItemEventChange> = {},
  transactionAmounts: number[] = [1000, 2000],
): ItemEventChange {
  return {
    ...createChange(overrides),
    txs: transactionAmounts.map((amount, i) => ({
      id: `tx-${i}`,
      amount,
      date: new Date().toISOString(),
      desc: `Transaction ${i}`,
    })),
  };
}

describe('ScheduleChangeAnalyzer', () => {
  describe('analyzeScheduleChange', () => {
    describe('when no customizations exist', () => {
      it('should return requiresClearing=false with no affected changes', () => {
        const oldSchedule = createSchedule();
        const newSchedule = createScheduleBase({ rep: true, weekly: true }); // Big timing change

        const result = analyzeScheduleChange(oldSchedule, newSchedule, []);

        expect(result.requiresClearing).toBe(false);
        expect(result.affectedChanges).toHaveLength(0);
        expect(result.transactionCount).toBe(0);
        expect(result.transactionTotal).toBe(0);
        expect(result.reason).toBe('No customizations exist');
      });

      it('should ignore changes for other schedules', () => {
        const oldSchedule = createSchedule({ id: 'schedule-1' });
        const newSchedule = createScheduleBase({ rep: true, weekly: true });
        const otherScheduleChange = createChange({ schId: 'schedule-2' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          otherScheduleChange,
        ]);

        expect(result.requiresClearing).toBe(false);
        expect(result.affectedChanges).toHaveLength(0);
        expect(result.reason).toBe('No customizations exist');
      });
    });

    describe('amount-only changes', () => {
      it('should not require clearing when only amount changes', () => {
        const oldSchedule = createSchedule({ amt: 5000 });
        const newSchedule = createScheduleBase({ amt: 10000 }); // Only amount different
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(false);
        expect(result.affectedChanges).toHaveLength(0);
        expect(result.reason).toBe(
          'Amount change only - customizations preserved',
        );
      });

      it('should not require clearing for zero to positive amount change', () => {
        const oldSchedule = createSchedule({ amt: 0 });
        const newSchedule = createScheduleBase({ amt: 5000 });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(false);
        expect(result.reason).toBe(
          'Amount change only - customizations preserved',
        );
      });
    });

    describe('end date extension', () => {
      it('should not require clearing when end date is removed (infinite extension)', () => {
        const oldSchedule = createSchedule({
          rep: true,
          weekly: true,
          dys: [1],
          beg: new Date('2025-01-01'),
          end: new Date('2025-06-30'),
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          beg: new Date('2025-01-01'),
          end: undefined, // Removed = extended infinitely
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(false);
        expect(result.reason).toBe(
          'End date extended - customizations preserved',
        );
      });

      it('should not require clearing when end date is moved later', () => {
        const oldSchedule = createSchedule({
          rep: true,
          weekly: true,
          dys: [1],
          beg: new Date('2025-01-01'),
          end: new Date('2025-06-30'),
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          beg: new Date('2025-01-01'),
          end: new Date('2025-12-31'), // Moved later
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(false);
        expect(result.reason).toBe(
          'End date extended - customizations preserved',
        );
      });
    });

    describe('timing changes that require clearing', () => {
      it('should require clearing when frequency changes (rep toggle)', () => {
        const oldSchedule = createSchedule({
          rep: false,
          on: new Date('2025-01-15'),
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
        });
        const change = createChange({ schId: 'schedule-1', amt: 6000 });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(true);
        expect(result.affectedChanges).toHaveLength(1);
        expect(result.affectedChanges[0].id).toBe('change-1');
        expect(result.reason).toBe(
          'Schedule timing changed - customizations will be cleared',
        );
      });

      it('should require clearing when weekly/monthly toggle changes', () => {
        const oldSchedule = createSchedule({
          rep: true,
          weekly: true,
          dys: [1],
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: false,
          dts: [15],
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(true);
        expect(result.affectedChanges).toHaveLength(1);
      });

      it('should require clearing when days of week change', () => {
        const oldSchedule = createSchedule({
          rep: true,
          weekly: true,
          dys: [1, 3, 5],
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [2, 4],
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(true);
      });

      it('should require clearing when days of month change', () => {
        const oldSchedule = createSchedule({
          rep: true,
          weekly: false,
          dts: [1, 15],
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: false,
          dts: [5, 20],
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(true);
      });

      it('should require clearing when start date changes', () => {
        const oldSchedule = createSchedule({
          rep: true,
          weekly: true,
          dys: [1],
          beg: new Date('2025-01-01'),
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          beg: new Date('2025-02-01'), // Start date changed
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(true);
      });

      it('should require clearing when end date is moved earlier', () => {
        const oldSchedule = createSchedule({
          rep: true,
          weekly: true,
          dys: [1],
          end: new Date('2025-12-31'),
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: new Date('2025-06-30'), // Moved earlier
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(true);
      });

      it('should require clearing when end date is added where none existed', () => {
        const oldSchedule = createSchedule({
          rep: true,
          weekly: true,
          dys: [1],
          end: undefined, // No end
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: new Date('2025-12-31'), // Added end
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(true);
      });

      it('should require clearing when every-N-weeks frequency changes', () => {
        const oldSchedule = createSchedule({
          rep: true,
          weekly: true,
          dys: [1],
          evy: 1,
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          evy: 2,
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(true);
      });

      it('should require clearing when one-time date changes', () => {
        const oldSchedule = createSchedule({
          rep: false,
          on: new Date('2025-01-15'),
        });
        const newSchedule = createScheduleBase({
          rep: false,
          on: new Date('2025-01-20'),
        });
        const change = createChange({ schId: 'schedule-1' });

        const result = analyzeScheduleChange(oldSchedule, newSchedule, [
          change,
        ]);

        expect(result.requiresClearing).toBe(true);
      });
    });

    describe('transaction counting', () => {
      it('should count transactions across affected changes', () => {
        const oldSchedule = createSchedule({
          rep: false,
          on: new Date('2025-01-15'),
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
        });
        const changes = [
          createChangeWithTransactions(
            { id: 'c1', schId: 'schedule-1' },
            [1000, 2000],
          ),
          createChangeWithTransactions({ id: 'c2', schId: 'schedule-1' }, [
            3000,
          ]),
        ];

        const result = analyzeScheduleChange(oldSchedule, newSchedule, changes);

        expect(result.requiresClearing).toBe(true);
        expect(result.affectedChanges).toHaveLength(2);
        expect(result.transactionCount).toBe(3); // 2 + 1
        expect(result.transactionTotal).toBe(6000); // 1000 + 2000 + 3000
      });

      it('should sum absolute values of negative transactions', () => {
        const oldSchedule = createSchedule({
          rep: false,
          on: new Date('2025-01-15'),
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
        });
        const changes = [
          createChangeWithTransactions(
            { schId: 'schedule-1' },
            [-1000, 2000, -3000],
          ),
        ];

        const result = analyzeScheduleChange(oldSchedule, newSchedule, changes);

        expect(result.transactionTotal).toBe(6000); // |-1000| + |2000| + |-3000|
      });

      it('should handle changes without transactions', () => {
        const oldSchedule = createSchedule({
          rep: false,
          on: new Date('2025-01-15'),
        });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
        });
        const changes = [
          createChange({ schId: 'schedule-1', amt: 6000 }), // No txs
        ];

        const result = analyzeScheduleChange(oldSchedule, newSchedule, changes);

        expect(result.transactionCount).toBe(0);
        expect(result.transactionTotal).toBe(0);
      });
    });

    describe('multiple schedules', () => {
      it('should only analyze changes for the specified schedule', () => {
        const oldSchedule = createSchedule({ id: 'schedule-1' });
        const newSchedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
        });
        const changes = [
          createChange({ id: 'c1', schId: 'schedule-1' }),
          createChange({ id: 'c2', schId: 'schedule-2' }),
          createChange({ id: 'c3', schId: 'schedule-1' }),
        ];

        const result = analyzeScheduleChange(oldSchedule, newSchedule, changes);

        expect(result.affectedChanges).toHaveLength(2);
        expect(result.affectedChanges.map((c) => c.id)).toEqual(['c1', 'c3']);
      });
    });
  });

  describe('hasSignificantScheduleChange', () => {
    describe('non-significant changes', () => {
      it('should return false for amount-only changes', () => {
        const old = createScheduleBase({ amt: 5000 });
        const updated = createScheduleBase({ amt: 10000 });

        expect(hasSignificantScheduleChange(old, updated)).toBe(false);
      });

      it('should return false for end date extension (removed)', () => {
        const old = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: new Date('2025-12-31'),
        });
        const updated = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: undefined,
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(false);
      });

      it('should return false for end date extension (moved later)', () => {
        const old = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: new Date('2025-06-30'),
        });
        const updated = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: new Date('2025-12-31'),
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(false);
      });

      it('should return false when nothing changes', () => {
        const schedule = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1, 3, 5],
          beg: new Date('2025-01-01'),
        });

        expect(hasSignificantScheduleChange(schedule, schedule)).toBe(false);
      });
    });

    describe('significant changes', () => {
      it('should return true when rep toggles from false to true', () => {
        const old = createScheduleBase({
          rep: false,
          on: new Date('2025-01-15'),
        });
        const updated = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });

      it('should return true when rep toggles from true to false', () => {
        const old = createScheduleBase({ rep: true, weekly: true, dys: [1] });
        const updated = createScheduleBase({
          rep: false,
          on: new Date('2025-01-15'),
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });

      it('should return true when weekly toggles', () => {
        const old = createScheduleBase({ rep: true, weekly: true, dys: [1] });
        const updated = createScheduleBase({
          rep: true,
          weekly: false,
          dts: [15],
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });

      it('should return true when frequency (evy) changes', () => {
        const old = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          evy: 1,
        });
        const updated = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          evy: 2,
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });

      it('should return true when days of week change', () => {
        const old = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1, 3, 5],
        });
        const updated = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [2, 4],
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });

      it('should return true when days of month change', () => {
        const old = createScheduleBase({
          rep: true,
          weekly: false,
          dts: [1, 15],
        });
        const updated = createScheduleBase({
          rep: true,
          weekly: false,
          dts: [5, 20],
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });

      it('should return true when start date changes', () => {
        const old = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          beg: new Date('2025-01-01'),
        });
        const updated = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          beg: new Date('2025-02-01'),
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });

      it('should return true when end date is added', () => {
        const old = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: undefined,
        });
        const updated = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: new Date('2025-12-31'),
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });

      it('should return true when end date is moved earlier', () => {
        const old = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: new Date('2025-12-31'),
        });
        const updated = createScheduleBase({
          rep: true,
          weekly: true,
          dys: [1],
          end: new Date('2025-06-30'),
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });

      it('should return true when one-time date changes', () => {
        const old = createScheduleBase({
          rep: false,
          on: new Date('2025-01-15'),
        });
        const updated = createScheduleBase({
          rep: false,
          on: new Date('2025-01-20'),
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(true);
      });
    });

    describe('date comparison edge cases', () => {
      it('should compare dates by date portion only (ignore time)', () => {
        const old = createScheduleBase({
          rep: false,
          on: new Date('2025-01-15T08:00:00Z'),
        });
        const updated = createScheduleBase({
          rep: false,
          on: new Date('2025-01-15T20:00:00Z'),
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(false);
      });

      it('should handle string dates', () => {
        const old = createScheduleBase({
          rep: false,
          on: '2025-01-15T12:00:00Z' as unknown as Date,
        });
        const updated = createScheduleBase({
          rep: false,
          on: '2025-01-15T12:00:00Z' as unknown as Date,
        });

        expect(hasSignificantScheduleChange(old, updated)).toBe(false);
      });
    });
  });

  describe('canDeleteScheduleWithoutWarning', () => {
    it('should return true when no changes exist for the schedule', () => {
      const changes: ItemEventChange[] = [];

      expect(canDeleteScheduleWithoutWarning('schedule-1', changes)).toBe(true);
    });

    it('should return true when changes exist only for other schedules', () => {
      const changes = [
        createChange({ schId: 'schedule-2' }),
        createChange({ schId: 'schedule-3' }),
      ];

      expect(canDeleteScheduleWithoutWarning('schedule-1', changes)).toBe(true);
    });

    it('should return false when changes exist for the schedule', () => {
      const changes = [createChange({ schId: 'schedule-1' })];

      expect(canDeleteScheduleWithoutWarning('schedule-1', changes)).toBe(
        false,
      );
    });

    it('should return false when at least one change exists for the schedule', () => {
      const changes = [
        createChange({ id: 'c1', schId: 'schedule-2' }),
        createChange({ id: 'c2', schId: 'schedule-1' }), // One match
        createChange({ id: 'c3', schId: 'schedule-3' }),
      ];

      expect(canDeleteScheduleWithoutWarning('schedule-1', changes)).toBe(
        false,
      );
    });
  });

  describe('getChangesForSchedule', () => {
    it('should return empty array when no changes match', () => {
      const changes = [
        createChange({ schId: 'schedule-2' }),
        createChange({ schId: 'schedule-3' }),
      ];

      const result = getChangesForSchedule('schedule-1', changes);

      expect(result).toEqual([]);
    });

    it('should return only changes for the specified schedule', () => {
      const changes = [
        createChange({ id: 'c1', schId: 'schedule-1' }),
        createChange({ id: 'c2', schId: 'schedule-2' }),
        createChange({ id: 'c3', schId: 'schedule-1' }),
      ];

      const result = getChangesForSchedule('schedule-1', changes);

      expect(result).toHaveLength(2);
      expect(result.map((c) => c.id)).toEqual(['c1', 'c3']);
    });

    it('should return all changes when all match', () => {
      const changes = [
        createChange({ id: 'c1', schId: 'schedule-1' }),
        createChange({ id: 'c2', schId: 'schedule-1' }),
      ];

      const result = getChangesForSchedule('schedule-1', changes);

      expect(result).toHaveLength(2);
    });
  });
});
