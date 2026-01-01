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

  describe('multi-week interval schedules (evy > 1 for weekly)', () => {
    it('should find next occurrence respecting 10-week interval', () => {
      // Original schedule: Dec 3, 2025 (Wednesday), every 10 weeks
      // Valid occurrences: Dec 3, Feb 11, Apr 22, Jul 1, Sep 9, Nov 18...
      // Start date: Dec 31, 2025 (also Wednesday) -> NOT valid (only 4 weeks from Dec 3)
      // Next valid: Feb 11, 2026 (10 weeks from Dec 3)
      const schedule: ValidatedBackupSchedule = {
        amt: 15625,
        rep: true,
        weekly: true,
        evy: 10,
        dys: [4], // Wednesday
        beg: '2025-12-31', // Restore start date (a Wednesday, but not on the 10-week interval)
      };
      const originalBeg = '2025-12-03'; // Original schedule start (Wednesday)

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-02-11'); // 10 weeks after Dec 3, 2025
    });

    it('should keep original date if it falls on valid interval', () => {
      // Original schedule: Dec 3, 2025 (Wednesday), every 10 weeks
      // Start date: Dec 3, 2025 -> exactly on the original start, should stay
      const schedule: ValidatedBackupSchedule = {
        amt: 15625,
        rep: true,
        weekly: true,
        evy: 10,
        dys: [4], // Wednesday
        beg: '2025-12-03', // Exactly on original start
      };
      const originalBeg = '2025-12-03';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2025-12-03');
    });

    it('should find correct date for biweekly (every 2 weeks) schedule', () => {
      // Original schedule: Dec 1, 2025 (Monday), every 2 weeks
      // Valid occurrences: Dec 1, Dec 15, Dec 29, Jan 12...
      // Start date: Dec 8, 2025 (Monday) -> NOT valid (only 1 week from Dec 1)
      // Next valid: Dec 15, 2025 (2 weeks from Dec 1)
      const schedule: ValidatedBackupSchedule = {
        amt: 5000,
        rep: true,
        weekly: true,
        evy: 2,
        dys: [2], // Monday
        beg: '2025-12-08', // A Monday, but not on the 2-week interval
      };
      const originalBeg = '2025-12-01'; // Original schedule start (Monday)

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2025-12-15'); // 2 weeks after Dec 1, 2025
    });

    it('should handle every 4 weeks schedule', () => {
      // Original schedule: Jan 6, 2025 (Monday), every 4 weeks
      // Valid occurrences: Jan 6, Feb 3, Mar 3, Mar 31...
      // Start date: Jan 20, 2025 (Monday) -> NOT valid (2 weeks from Jan 6)
      // Next valid: Feb 3, 2025 (4 weeks from Jan 6)
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: true,
        evy: 4,
        dys: [2], // Monday
        beg: '2025-01-20', // A Monday, but not on the 4-week interval
      };
      const originalBeg = '2025-01-06'; // Original schedule start (Monday)

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2025-02-03'); // 4 weeks after Jan 6, 2025
    });

    it('should work with simple weekly (evy=1) without originalBeg', () => {
      // Weekly schedules should work normally without needing originalBeg
      const schedule: ValidatedBackupSchedule = {
        amt: 10000,
        rep: true,
        weekly: true,
        evy: 1,
        dys: [6], // Friday
        beg: '2025-12-31', // Wednesday
      };

      const result = correctScheduleStartDate(schedule);

      expect(result.beg).toBe('2026-01-02'); // Next Friday
    });

    it('should find next occurrence when start date is between valid weeks', () => {
      // Original schedule: Dec 3, 2025 (Wednesday), every 5 weeks
      // Valid occurrences: Dec 3, Jan 7, Feb 11...
      // Start date: Dec 17, 2025 (Wednesday) -> 2 weeks from Dec 3, not valid
      // Next valid: Jan 7, 2026 (5 weeks from Dec 3)
      const schedule: ValidatedBackupSchedule = {
        amt: 7500,
        rep: true,
        weekly: true,
        evy: 5,
        dys: [4], // Wednesday
        beg: '2025-12-17', // A Wednesday, but not on the 5-week interval
      };
      const originalBeg = '2025-12-03';

      const result = correctScheduleStartDate(schedule, undefined, originalBeg);

      expect(result.beg).toBe('2026-01-07'); // 5 weeks after Dec 3, 2025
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
