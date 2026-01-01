import { describe, it, expect } from 'vitest';
import { correctScheduleStartDate } from './backup.schema';
import type { BaseFullSchedule } from '../budget-data';

type ValidatedBackupSchedule = BaseFullSchedule;

describe('correctScheduleStartDate', () => {
  describe('one-time schedules', () => {
    it('should return one-time schedules unchanged', () => {
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: false,
        on: '2025-03-15',
      };

      const result = correctScheduleStartDate(schedule);

      expect(result).toEqual(schedule);
    });
  });

  describe('monthly schedules (evy=1)', () => {
    it('should find next occurrence when start date is before target day', () => {
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: '2025-12-10', // Dec 10, target is 15th
      };

      const result = correctScheduleStartDate(schedule);

      expect(result.beg).toBe('2025-12-15'); // Same month, day 15
    });

    it('should find next month when start date is after target day', () => {
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: '2025-12-20', // Dec 20, target is 15th - already passed
      };

      const result = correctScheduleStartDate(schedule);

      expect(result.beg).toBe('2026-01-15'); // Next month
    });

    it('should return same date if already on target day', () => {
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: '2025-12-15',
      };

      const result = correctScheduleStartDate(schedule);

      expect(result.beg).toBe('2025-12-15');
    });
  });

  describe('quarterly schedules (evy=3) - respects 3-month interval', () => {
    it('should find next quarterly occurrence - February pattern', () => {
      // Original schedule: Feb 20, quarterly
      // Valid months: Feb, May, Aug, Nov
      // Start date: Dec 31 -> next valid is Feb 20
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 3,
        dts: [20],
        beg: '2025-12-31',
      };
      const originalBeg = '2025-02-20'; // Original was February

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-02-20');
    });

    it('should find next quarterly occurrence - April pattern', () => {
      // Original schedule: Apr 10, quarterly
      // Valid months: Apr, Jul, Oct, Jan
      // Start date: Dec 31 -> next valid is Jan 10
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 3,
        dts: [10],
        beg: '2025-12-31',
      };
      const originalBeg = '2025-04-10'; // Original was April

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-01-10');
    });

    it('should stay in same month if valid and day not passed', () => {
      // Original schedule: Jan 15, quarterly
      // Valid months: Jan, Apr, Jul, Oct
      // Start date: Jan 10 -> same month, day 15
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 3,
        dts: [15],
        beg: '2026-01-10',
      };
      const originalBeg = '2025-01-15';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-01-15');
    });

    it('should skip to next quarter if day already passed', () => {
      // Original schedule: Jan 15, quarterly
      // Valid months: Jan, Apr, Jul, Oct
      // Start date: Jan 20 -> next valid is Apr 15
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 3,
        dts: [15],
        beg: '2026-01-20',
      };
      const originalBeg = '2025-01-15';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-04-15');
    });
  });

  describe('annual schedules (evy=12) - respects 12-month interval (same month each year)', () => {
    it('should find next annual occurrence - November pattern', () => {
      // Original schedule: Nov 15, annual
      // Start date: Dec 31, 2025 -> next valid is Nov 15, 2026
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 12,
        dts: [15],
        beg: '2025-12-31',
      };
      const originalBeg = '2024-11-15'; // Original was November

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-11-15');
    });

    it('should find next annual occurrence - March pattern', () => {
      // Original schedule: Mar 15, annual
      // Start date: Dec 31, 2025 -> next valid is Mar 15, 2026
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 12,
        dts: [15],
        beg: '2025-12-31',
      };
      const originalBeg = '2024-03-15';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-03-15');
    });

    it('should stay in same year if month not passed', () => {
      // Original schedule: Dec 25, annual
      // Start date: Dec 10, 2025 -> same month, day 25
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 12,
        dts: [25],
        beg: '2025-12-10',
      };
      const originalBeg = '2024-12-25';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2025-12-25');
    });

    it('should skip to next year if day already passed', () => {
      // Original schedule: Dec 15, annual
      // Start date: Dec 20, 2025 -> next valid is Dec 15, 2026
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 12,
        dts: [15],
        beg: '2025-12-20',
      };
      const originalBeg = '2024-12-15';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-12-15');
    });

    it('should handle January annual schedules correctly', () => {
      // Original schedule: Jan 1, annual
      // Start date: Dec 31, 2025 -> next valid is Jan 1, 2026
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 12,
        dts: [1],
        beg: '2025-12-31',
      };
      const originalBeg = '2025-01-01';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-01-01');
    });
  });

  describe('weekly schedules', () => {
    it('should find next occurrence of target day', () => {
      // Target: Friday (day 6 in schema, 5 in JS)
      // Start: Wednesday Dec 31, 2025
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: true,
        evy: 1,
        dys: [6], // Friday
        beg: '2025-12-31', // Wednesday
      };

      const result = correctScheduleStartDate(schedule);

      expect(result.beg).toBe('2026-01-02'); // Friday
    });

    it('should return same date if already on target day', () => {
      // Target: Wednesday (day 4 in schema)
      // Start: Wednesday Dec 31, 2025
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: true,
        evy: 1,
        dys: [4], // Wednesday
        beg: '2025-12-31', // Wednesday
      };

      const result = correctScheduleStartDate(schedule);

      expect(result.beg).toBe('2025-12-31');
    });
  });

  describe('bimonthly schedules (evy=2)', () => {
    it('should find next bimonthly occurrence', () => {
      // Original schedule: Jan 15, bimonthly
      // Valid months: Jan, Mar, May, Jul, Sep, Nov
      // Start date: Dec 31 -> next valid is Jan 15
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 2,
        dts: [15],
        beg: '2025-12-31',
      };
      const originalBeg = '2025-01-15';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-01-15');
    });

    it('should skip invalid month for bimonthly', () => {
      // Original schedule: Jan 15, bimonthly
      // Valid months: Jan, Mar, May, Jul, Sep, Nov
      // Start date: Feb 10 -> Feb is invalid, next is Mar 15
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 2,
        dts: [15],
        beg: '2026-02-10',
      };
      const originalBeg = '2025-01-15';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-03-15');
    });
  });

  describe('edge cases', () => {
    it('should handle last day of month (day 32)', () => {
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [32], // Last day of month
        beg: '2025-02-15', // Feb has 28 days
      };

      const result = correctScheduleStartDate(schedule);

      expect(result.beg).toBe('2025-02-28');
    });

    it('should handle quarterly with last day of month', () => {
      // Original: Jan 31 (last day), quarterly
      // Valid months: Jan, Apr, Jul, Oct
      // Start: Dec 31 -> next is Jan 31
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 3,
        dts: [32],
        beg: '2025-12-31',
      };
      const originalBeg = '2025-01-31';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-01-31');
    });

    it('should work without originalBegDate for monthly schedules', () => {
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: '2025-12-10',
      };

      // No originalBegDate - should work fine for monthly
      const result = correctScheduleStartDate(schedule);

      expect(result.beg).toBe('2025-12-15');
    });

    it('should handle annual without originalBegDate by using current month', () => {
      // Without originalBegDate, annual schedules use the start date's month
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: false,
        evy: 12,
        dts: [15],
        beg: '2025-12-31', // December
      };

      // No originalBegDate - will use December as the valid month
      const result = correctScheduleStartDate(schedule);

      expect(result.beg).toBe('2026-12-15');
    });
  });
});
