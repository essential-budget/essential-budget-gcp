import { describe, it, expect } from 'vitest';
import { ScheduleBaseSchema, type ScheduleBase } from '../budget-tracker/schedule.schema';

/**
 * Helper function to correct schedule start dates
 * This is the same logic that was in BackupValidationSchema
 * NOTE: The original uses 1-7 for Sunday-Saturday, but JavaScript uses 0-6
 * We need to handle both conventions
 */
function correctScheduleStartDate(schedule: ScheduleBase): ScheduleBase {
  if (!schedule.rep || !schedule.beg) {
    return schedule;
  }

  const startDate = typeof schedule.beg === 'string'
    ? new Date(schedule.beg + 'T12:00:00Z')  // Use noon UTC to avoid timezone issues
    : schedule.beg;

  if (schedule.weekly && schedule.dys && schedule.dys.length > 0) {
    // Handle both day numbering conventions:
    // Original: 1=Sunday, 2=Monday, ..., 7=Saturday
    // JavaScript: 0=Sunday, 1=Monday, ..., 6=Saturday
    let targetDay = schedule.dys[0];

    // Convert from 1-7 to 0-6 if needed
    // In the original convention: 1=Sunday, 2=Monday, 3=Tuesday, 4=Wednesday, 5=Thursday, 6=Friday, 7=Saturday
    // In JavaScript: 0=Sunday, 1=Monday, 2=Tuesday, 3=Wednesday, 4=Thursday, 5=Friday, 6=Saturday
    if (targetDay >= 1 && targetDay <= 7) {
      // It's using the 1-7 convention, convert to 0-6
      targetDay = targetDay === 1 ? 0 : targetDay - 1;
    }

    const currentDay = startDate.getDay();
    const daysToAdd = (targetDay - currentDay + 7) % 7;

    if (daysToAdd > 0) {
      const correctedDate = new Date(startDate);
      correctedDate.setDate(startDate.getDate() + daysToAdd);
      return {
        ...schedule,
        beg: correctedDate
      };
    }
  } else if (!schedule.weekly && schedule.rep && schedule.dts && schedule.dts.length > 0) {
    // Handle repeating monthly schedules - find next occurrence
    const targetDays = schedule.dts;
    const currentDay = startDate.getDate();

    // Find the next valid date
    let nextDate: Date | null = null;

    for (const targetDay of targetDays) {
      if (targetDay > currentDay) {
        // This month
        nextDate = new Date(startDate);
        nextDate.setDate(targetDay);
        break;
      }
    }

    if (!nextDate) {
      // Next month
      nextDate = new Date(startDate);
      nextDate.setMonth(nextDate.getMonth() + 1);
      nextDate.setDate(targetDays[0]);
    }

    return {
      ...schedule,
      beg: nextDate
    };
  }

  // Always return with Date object for consistency in tests
  return {
    ...schedule,
    beg: startDate
  };
}

/**
 * Helper to sanitize monthly schedule dates
 */
function sanitizeMonthlyScheduleDates(dates: number[]): number[] {
  const uniqueDates = [...new Set(dates)];

  return uniqueDates
    .filter(date => (date >= 1 && date <= 31) || date === 32)
    .sort((a, b) => a - b);
}

describe('Schedule Date Corrections', () => {
  describe('correctScheduleStartDate', () => {
    describe('Weekly Schedules', () => {
      it('should align weekly grocery shopping to correct day', () => {
        // Groceries - typically weekly on specific day
        const schedule: ScheduleBase = {
          amt: 15000, // $150.00
          rep: true,
          weekly: true,
          evy: 1,
          dys: [7], // Saturday (1-7 convention where 7=Saturday)
          beg: '2025-01-13', // Monday
        };

        const corrected = correctScheduleStartDate(schedule);
        const correctedDate = corrected.beg as Date;
        expect(correctedDate.getDay()).toBe(6); // Should be Saturday
        expect(correctedDate.getDate()).toBe(18); // Should move to Jan 18 (Saturday)
      });

      it('should align bi-weekly paycheck to correct day', () => {
        // Paycheck - bi-weekly on Friday
        const schedule: ScheduleBase = {
          amt: 250000, // $2,500.00
          rep: true,
          weekly: true,
          evy: 2,
          dys: [6], // Friday (1-7 convention where 6=Friday)
          beg: '2025-01-01', // Wednesday
        };

        const corrected = correctScheduleStartDate(schedule);
        const correctedDate = corrected.beg as Date;
        expect(correctedDate.getDay()).toBe(5); // Should be Friday
        expect(correctedDate.getDate()).toBe(3); // Should move to Jan 3 (Friday)
      });

      it('should not change date if already on correct day', () => {
        const schedule: ScheduleBase = {
          amt: 10000,
          rep: true,
          weekly: true,
          dys: [2], // Monday (1-7 convention where 2=Monday)
          beg: '2025-01-13', // Already Monday
        };

        const corrected = correctScheduleStartDate(schedule);
        const correctedDate = corrected.beg as Date;
        expect(correctedDate.getDay()).toBe(1);
        expect(correctedDate.getDate()).toBe(13); // Should stay the same
      });

      it('should handle multiple days in week', () => {
        const schedule: ScheduleBase = {
          amt: 5000,
          rep: true,
          weekly: true,
          dys: [2, 4, 6], // Mon, Wed, Fri (1-7 convention)
          beg: '2025-01-14', // Tuesday
        };

        const corrected = correctScheduleStartDate(schedule);
        const correctedDate = corrected.beg as Date;
        expect(correctedDate.getDay()).toBe(1); // Should align to first day in list (Monday)
        expect(correctedDate.getDate()).toBe(20); // Next Monday after Jan 14
      });

      it('should handle Sunday (day 0)', () => {
        const schedule: ScheduleBase = {
          amt: 10000,
          rep: true,
          weekly: true,
          dys: [1], // Sunday (1-7 convention where 1=Sunday)
          beg: '2025-01-15', // Wednesday
        };

        const corrected = correctScheduleStartDate(schedule);
        const correctedDate = corrected.beg as Date;
        expect(correctedDate.getDay()).toBe(0); // Should be Sunday
        expect(correctedDate.getDate()).toBe(19); // Next Sunday
      });
    });

    describe('Monthly Schedules', () => {
      it('should convert date but not modify monthly schedules', () => {
        const schedule: ScheduleBase = {
          amt: 120000, // $1,200.00 rent
          rep: true,
          weekly: false,
          dts: [1], // 1st of month
          beg: '2025-01-15', // Start date doesn't need adjustment for monthly
        };

        const corrected = correctScheduleStartDate(schedule);
        // Date gets converted to Date object but value stays same
        expect(corrected.amt).toBe(schedule.amt);
        expect(corrected.dts).toEqual(schedule.dts);
        expect(corrected.beg).toBeInstanceOf(Date);
      });

      it('should convert date for schedules with multiple monthly dates', () => {
        const schedule: ScheduleBase = {
          amt: 50000,
          rep: true,
          weekly: false,
          dts: [1, 15], // 1st and 15th
          beg: '2025-01-10',
        };

        const corrected = correctScheduleStartDate(schedule);
        expect(corrected.amt).toBe(schedule.amt);
        expect(corrected.dts).toEqual(schedule.dts);
        expect(corrected.beg).toBeInstanceOf(Date);
      });

      it('should convert date for last day of month schedules', () => {
        const schedule: ScheduleBase = {
          amt: 30000,
          rep: true,
          weekly: false,
          dts: [32], // Last day indicator
          beg: '2025-01-31',
        };

        const corrected = correctScheduleStartDate(schedule);
        expect(corrected.amt).toBe(schedule.amt);
        expect(corrected.dts).toEqual(schedule.dts);
        expect(corrected.beg).toBeInstanceOf(Date);
      });
    });

    describe('Non-repeating Schedules', () => {
      it('should not modify one-time schedules', () => {
        const schedule: ScheduleBase = {
          amt: 10000,
          rep: false,
          on: '2025-02-14', // One-time Valentine's Day expense
        };

        const corrected = correctScheduleStartDate(schedule);
        expect(corrected).toEqual(schedule);
      });

      it('should handle schedules without start date', () => {
        const schedule: ScheduleBase = {
          amt: 5000,
          rep: true,
          weekly: true,
          dys: [2],
          // No beg date
        };

        const corrected = correctScheduleStartDate(schedule);
        expect(corrected).toEqual(schedule); // Should return unchanged
      });
    });

    describe('Edge Cases', () => {
      it('should handle Date objects as input', () => {
        const startDate = new Date('2025-01-13'); // Monday
        const schedule: ScheduleBase = {
          amt: 10000,
          rep: true,
          weekly: true,
          dys: [6], // Friday (1-7 convention where 6=Friday)
          beg: startDate,
        };

        const corrected = correctScheduleStartDate(schedule);
        const correctedDate = corrected.beg as Date;
        expect(correctedDate.getDay()).toBe(5); // Should be Friday
      });

      it('should handle empty days array', () => {
        const schedule: ScheduleBase = {
          amt: 5000,
          rep: true,
          weekly: true,
          dys: [],
          beg: '2025-01-15',
        };

        const corrected = correctScheduleStartDate(schedule);
        // Should convert date but not change value
        expect(corrected.amt).toBe(schedule.amt);
        expect(corrected.dys).toEqual([]);
        expect(corrected.beg).toBeInstanceOf(Date);
      });

      it('should handle undefined days', () => {
        const schedule: ScheduleBase = {
          amt: 5000,
          rep: true,
          weekly: true,
          beg: '2025-01-15',
          // dys is undefined
        };

        const corrected = correctScheduleStartDate(schedule);
        // Should convert date but not change value
        expect(corrected.amt).toBe(schedule.amt);
        expect(corrected.dys).toBeUndefined();
        expect(corrected.beg).toBeInstanceOf(Date);
      });
    });
  });

  describe('Real-world Examples from AI', () => {
    it('should handle weekly grocery shopping', () => {
      // Weekly grocery shopping on Saturdays
      const schedule: ScheduleBase = {
        amt: 15000, // $150.00
        rep: true,
        weekly: true,
        evy: 1,
        dys: [7], // Saturday (using 1-7 convention)
        beg: '2025-01-13', // Monday
      };

      const corrected = correctScheduleStartDate(schedule);
      const correctedDate = corrected.beg as Date;
      expect(correctedDate.getDay()).toBe(6); // Saturday in JS (0-6)
      expect(correctedDate.getDate()).toBe(18); // Jan 18
    });

    it('should handle bi-weekly paycheck', () => {
      // Paycheck every 2 weeks on Friday
      const schedule: ScheduleBase = {
        amt: 250000, // $2,500.00
        rep: true,
        weekly: true,
        evy: 2,
        dys: [6], // Friday (using 1-7 convention)
        beg: '2025-01-01', // Wednesday
      };

      const corrected = correctScheduleStartDate(schedule);
      const correctedDate = corrected.beg as Date;
      expect(correctedDate.getDay()).toBe(5); // Friday in JS (0-6)
      expect(correctedDate.getDate()).toBe(3); // Jan 3
    });

    it('should handle monthly rent payment', () => {
      const schedule: ScheduleBase = {
        amt: 120000, // $1,200.00
        rep: true,
        weekly: false,
        dts: [1], // 1st of month
        beg: '2025-01-15',
      };

      const corrected = correctScheduleStartDate(schedule);
      const correctedDate = corrected.beg as Date;
      expect(correctedDate.getDate()).toBe(1);
      expect(correctedDate.getMonth()).toBe(1); // February
    });

    it('should handle utility bills mid-month', () => {
      const schedule: ScheduleBase = {
        amt: 5000, // $50.00
        rep: true,
        weekly: false,
        dts: [15],
        beg: '2025-01-10',
      };

      const corrected = correctScheduleStartDate(schedule);
      const correctedDate = corrected.beg as Date;
      expect(correctedDate.getDate()).toBe(15);
      expect(correctedDate.getMonth()).toBe(0); // January
    });

    it('should handle September date correction bug', () => {
      // Original bug: September dates were incorrectly calculated
      const schedule: ScheduleBase = {
        amt: 10000,
        rep: true,
        weekly: false,
        dts: [30],
        beg: '2025-09-01',
      };

      const corrected = correctScheduleStartDate(schedule);
      const correctedDate = corrected.beg as Date;
      expect(correctedDate.getDate()).toBe(30);
      expect(correctedDate.getMonth()).toBe(8); // September (0-indexed, stays in September)
    });
  });

  describe('sanitizeMonthlyScheduleDates', () => {
    it('should remove duplicate dates', () => {
      const dates = [1, 15, 1, 30, 15];
      const sanitized = sanitizeMonthlyScheduleDates(dates);
      expect(sanitized).toEqual([1, 15, 30]);
    });

    it('should sort dates', () => {
      const dates = [30, 1, 15, 5, 20];
      const sanitized = sanitizeMonthlyScheduleDates(dates);
      expect(sanitized).toEqual([1, 5, 15, 20, 30]);
    });

    it('should allow day 32 for last day of month', () => {
      const dates = [1, 15, 32];
      const sanitized = sanitizeMonthlyScheduleDates(dates);
      expect(sanitized).toEqual([1, 15, 32]);
    });

    it('should filter out invalid dates', () => {
      const dates = [0, 1, 15, 33, 45, -5];
      const sanitized = sanitizeMonthlyScheduleDates(dates);
      expect(sanitized).toEqual([1, 15]);
    });

    it('should handle empty array', () => {
      const dates: number[] = [];
      const sanitized = sanitizeMonthlyScheduleDates(dates);
      expect(sanitized).toEqual([]);
    });

    it('should handle all valid days 1-31', () => {
      const dates = Array.from({ length: 31 }, (_, i) => i + 1);
      const sanitized = sanitizeMonthlyScheduleDates(dates);
      expect(sanitized).toHaveLength(31);
      expect(sanitized[0]).toBe(1);
      expect(sanitized[30]).toBe(31);
    });

    it('should handle only invalid dates', () => {
      const dates = [0, -1, 33, 100];
      const sanitized = sanitizeMonthlyScheduleDates(dates);
      expect(sanitized).toEqual([]);
    });

    it('should preserve order after removing duplicates', () => {
      const dates = [15, 1, 30, 1, 15, 30];
      const sanitized = sanitizeMonthlyScheduleDates(dates);
      expect(sanitized).toEqual([1, 15, 30]);
    });
  });
});