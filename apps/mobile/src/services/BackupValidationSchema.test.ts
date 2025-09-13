import { describe, it, expect } from 'vitest';
import {
  correctScheduleStartDate,
  sanitizeMonthlyScheduleDates,
  type ValidatedBackupSchedule,
} from './BackupValidationSchema';

describe('correctScheduleStartDate', () => {
  describe('Weekly Schedules', () => {
    it('should align weekly grocery shopping to correct day', () => {
      // Groceries - typically weekly on specific day
      const schedule: ValidatedBackupSchedule = {
        amt: 15000, // $150.00
        rep: true,
        weekly: true,
        evy: 1,
        dys: [7], // Saturday
        beg: '2025-01-13', // Monday
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-18'); // Should move to Saturday
    });

    it('should align bi-weekly paycheck to correct day', () => {
      // Paycheck - bi-weekly on Friday
      const schedule: ValidatedBackupSchedule = {
        amt: 250000, // $2,500.00
        rep: true,
        weekly: true,
        evy: 2,
        dys: [6], // Friday
        beg: '2025-01-14', // Tuesday
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-17'); // Should move to Friday
    });

    it('should handle multiple days per week (gym classes)', () => {
      // Gym classes - Monday, Wednesday, Friday
      const schedule: ValidatedBackupSchedule = {
        amt: 5000, // $50.00
        rep: true,
        weekly: true,
        evy: 1,
        dys: [2, 4, 6], // Mon, Wed, Fri
        beg: '2025-01-14', // Tuesday
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-15'); // Should move to Wednesday (closest)
    });

    it('should handle Sunday correctly (church donation)', () => {
      // Church donation - every Sunday
      const schedule: ValidatedBackupSchedule = {
        amt: 2000, // $20.00
        rep: true,
        weekly: true,
        evy: 1,
        dys: [1], // Sunday
        beg: '2025-01-15', // Wednesday
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-19'); // Should move to Sunday (Jan 19 is a Sunday)
    });

    it('should keep date if already on correct day', () => {
      // Gas - weekly on Monday
      const schedule: ValidatedBackupSchedule = {
        amt: 6000, // $60.00
        rep: true,
        weekly: true,
        evy: 1,
        dys: [2], // Monday
        beg: '2025-01-13', // Monday
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-13'); // Should stay on Monday
    });

    it('should handle dining out (Fri/Sat)', () => {
      // Dining out - Friday or Saturday
      const schedule: ValidatedBackupSchedule = {
        amt: 8000, // $80.00
        rep: true,
        weekly: true,
        evy: 1,
        dys: [6, 7], // Friday, Saturday
        beg: '2025-01-13', // Monday
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-17'); // Should move to Friday (first available)
    });
  });

  describe('Monthly Schedules', () => {
    it('should align rent to 1st of month', () => {
      // Rent - 1st of every month
      const schedule: ValidatedBackupSchedule = {
        amt: 200000, // $2,000.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [1],
        beg: '2025-01-15', // 15th
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-02-01'); // Should move to next month's 1st
    });

    it('should align mortgage to correct date', () => {
      // Mortgage - 15th of every month
      const schedule: ValidatedBackupSchedule = {
        amt: 250000, // $2,500.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: '2025-01-10', // 10th
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-15'); // Should move to 15th of same month
    });

    it('should handle credit card payments (multiple dates)', () => {
      // Credit card - due on 5th or 20th
      const schedule: ValidatedBackupSchedule = {
        amt: 50000, // $500.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [5, 20],
        beg: '2025-01-08', // 8th
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-20'); // Should move to 20th (next available)
    });

    it('should handle utilities (mid-month)', () => {
      // Utilities - 15th of every month
      const schedule: ValidatedBackupSchedule = {
        amt: 15000, // $150.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: '2025-01-20', // 20th
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-02-15'); // Should move to next month's 15th
    });

    it('should handle car payment (end of month)', () => {
      // Car payment - 28th of every month
      const schedule: ValidatedBackupSchedule = {
        amt: 45000, // $450.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [28],
        beg: '2025-01-30', // 30th
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-02-28'); // Should move to next month's 28th
    });

    it('should handle insurance (quarterly)', () => {
      // Insurance - 1st of every 3 months
      const schedule: ValidatedBackupSchedule = {
        amt: 60000, // $600.00
        rep: true,
        weekly: false,
        evy: 3,
        dts: [1],
        beg: '2025-01-15', // 15th
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-02-01'); // Should move to next month's 1st
    });

    it('should keep date if already on correct day', () => {
      // Phone bill - 15th of every month
      const schedule: ValidatedBackupSchedule = {
        amt: 8000, // $80.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: '2025-01-15', // Already on 15th
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-15'); // Should stay on 15th
    });

    it('should handle streaming services (various dates)', () => {
      const schedule: ValidatedBackupSchedule = {
        amt: 1599, // $15.99
        rep: true,
        weekly: false,
        evy: 1,
        dts: [7],
        beg: '2025-01-03', // 3rd
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-07'); // Should move to 7th of same month
    });

    it('should handle multiple possible payment dates', () => {
      // Note: dates at 1 and 30 would be sanitized to just [1] due to variation detection
      // This test now verifies the sanitization + correction behavior
      const schedule: ValidatedBackupSchedule = {
        amt: 10000, // $100.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [1, 10, 20, 30],
        beg: '2025-01-05', // 5th
      };

      const corrected = correctScheduleStartDate(schedule);
      // After sanitization, dts becomes [1], and since we're on the 5th,
      // it moves to next month's 1st
      expect(corrected.beg).toBe('2025-02-01');
    });
  });

  describe('Edge Cases', () => {
    it('should handle February correctly for dates beyond 28', () => {
      // Bill due on 30th - February only has 28/29 days
      const schedule: ValidatedBackupSchedule = {
        amt: 10000, // $100.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [30],
        beg: '2025-02-15', // Start in February
      };

      const corrected = correctScheduleStartDate(schedule);
      // Should move to March 30th since Feb doesn't have 30 days
      expect(corrected.beg).toBe('2025-03-30');
    });

    it('should handle year boundary correctly', () => {
      // Rent starting late December
      const schedule: ValidatedBackupSchedule = {
        amt: 200000, // $2,000.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [1],
        beg: '2024-12-28', // Dec 28
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-01'); // Should move to Jan 1st
    });

    it('should handle weekly schedule crossing year boundary', () => {
      // Weekly payment starting end of year
      const schedule: ValidatedBackupSchedule = {
        amt: 10000, // $100.00
        rep: true,
        weekly: true,
        evy: 1,
        dys: [2], // Monday
        beg: '2024-12-31', // Tuesday
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-06'); // Should move to Monday in new year
    });

    it('should not modify one-time schedules', () => {
      // One-time payment
      const schedule: ValidatedBackupSchedule = {
        amt: 50000, // $500.00
        rep: false,
        on: '2025-01-15',
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected).toEqual(schedule); // Should not change
    });

    it('should not modify schedules without specific days', () => {
      // Daily schedule without specific days
      const schedule: ValidatedBackupSchedule = {
        amt: 1000, // $10.00
        rep: true,
        weekly: true,
        evy: 1,
        beg: '2025-01-15',
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-15'); // Should not change
    });
  });

  describe('Current date bug', () => {
    it('should correct Friday Sep 12, 2025 to Thursday Sep 18 for Thursday schedule', () => {
      // This is the exact issue from the screenshot
      const schedule: ValidatedBackupSchedule = {
        amt: 224948, // $2,249.48
        rep: true,
        weekly: true,
        evy: 1,
        dys: [5], // Thursday
        beg: '2025-09-12', // Friday Sep 12, 2025
      };

      const corrected = correctScheduleStartDate(schedule);
      // Should move to next Thursday (Sep 18)
      expect(corrected.beg).toBe('2025-09-18');
    });

    it('should correct Friday to previous Thursday if looking backward', () => {
      // Alternative: if we wanted to go to previous Thursday
      const schedule: ValidatedBackupSchedule = {
        amt: 224948, // $2,249.48
        rep: true,
        weekly: true,
        evy: 1,
        dys: [5], // Thursday
        beg: '2025-09-12', // Friday Sep 12, 2025
      };

      const corrected = correctScheduleStartDate(schedule);
      // Our logic always goes forward, so should be Sep 18
      expect(corrected.beg).not.toBe('2025-09-11'); // Not previous Thursday
      expect(corrected.beg).toBe('2025-09-18'); // Next Thursday
    });
  });

  describe('Real-world AI-generated examples', () => {
    it('should keep paycheck on Thursday when already correct', () => {
      // Actual user's paycheck data - already on correct day
      const schedule: ValidatedBackupSchedule = {
        amt: 224948, // $2,249.48
        rep: true,
        weekly: true,
        evy: 1, // Weekly
        dys: [5], // Thursday (5 in schema where 1=Sunday)
        beg: '2025-01-02', // Thursday Jan 2, 2025
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-02'); // Should stay on Thursday
    });

    it('should correct salary payment to Friday', () => {
      // AI might generate salary starting on wrong day
      const schedule: ValidatedBackupSchedule = {
        amt: 461700, // $4,617.00
        rep: true,
        weekly: true,
        evy: 2, // Bi-weekly
        dys: [6], // Friday
        beg: '2025-01-12', // Sunday (wrong day)
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-17'); // Should move to Friday
    });

    it('should correct gym membership to 1st', () => {
      // Gym membership on wrong date
      const schedule: ValidatedBackupSchedule = {
        amt: 3000, // $30.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [1],
        beg: '2025-01-12', // 12th (wrong date)
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-02-01'); // Should move to next 1st
    });

    it('should correct car insurance to correct dates', () => {
      // Car insurance - 15th of month
      const schedule: ValidatedBackupSchedule = {
        amt: 13500, // $135.00
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: '2025-01-12', // 12th
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-15'); // Should move to 15th
    });

    it('should handle coffee shop visits (Mon-Fri)', () => {
      // Coffee - weekdays only
      const schedule: ValidatedBackupSchedule = {
        amt: 500, // $5.00
        rep: true,
        weekly: true,
        evy: 1,
        dys: [2, 3, 4, 5, 6], // Mon-Fri
        beg: '2025-01-12', // Sunday
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-13'); // Should move to Monday
    });

    it('should handle weekend activities (Sat-Sun)', () => {
      // Weekend entertainment
      const schedule: ValidatedBackupSchedule = {
        amt: 5000, // $50.00
        rep: true,
        weekly: true,
        evy: 1,
        dys: [7, 1], // Saturday, Sunday
        beg: '2025-01-15', // Wednesday
      };

      const corrected = correctScheduleStartDate(schedule);
      expect(corrected.beg).toBe('2025-01-18'); // Should move to Saturday
    });
  });
});

describe('sanitizeMonthlyScheduleDates', () => {
  it('should detect and fix Verizon-style payment date variations', () => {
    // The problematic case: dates at 1st and 30th representing same monthly payment
    const schedule: ValidatedBackupSchedule = {
      amt: 8500, // $85.00
      rep: true,
      weekly: false,
      evy: 1,
      dts: [1, 30], // AI incorrectly set both dates
      beg: '2025-01-01',
    };

    const sanitized = sanitizeMonthlyScheduleDates(schedule);
    expect(sanitized.dts).toEqual([1]); // Should only have one date
  });

  it('should detect dates too close together as same payment', () => {
    // Dates within 3 days likely represent processing delays
    const schedule: ValidatedBackupSchedule = {
      amt: 5000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [15, 16, 17], // Payment processed over multiple days
      beg: '2025-01-15',
    };

    const sanitized = sanitizeMonthlyScheduleDates(schedule);
    expect(sanitized.dts).toEqual([15]); // Should use earliest date
  });

  it('should handle 12th, 13th, 14th as single payment using earliest date', () => {
    // The specific example mentioned: payment variations on consecutive days
    const schedule: ValidatedBackupSchedule = {
      amt: 7500,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [12, 13, 14], // Payment date varies slightly
      beg: '2025-01-12',
    };

    const sanitized = sanitizeMonthlyScheduleDates(schedule);
    expect(sanitized.dts).toEqual([12]); // Should use the 12th (earliest)
  });

  it('should handle multiple clusters of dates correctly', () => {
    // Complex case: two separate payments that each have processing variations
    const schedule: ValidatedBackupSchedule = {
      amt: 3000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [5, 6, 7, 20, 21], // Two payments: one around 5th, one around 20th
      beg: '2025-01-05',
    };

    const sanitized = sanitizeMonthlyScheduleDates(schedule);
    expect(sanitized.dts).toEqual([5, 20]); // Should consolidate to earliest of each cluster
  });

  it('should preserve legitimate multiple payment dates', () => {
    // Some bills genuinely have multiple payment options mid-month
    const schedule: ValidatedBackupSchedule = {
      amt: 2500,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [10, 20], // Legitimate bi-monthly within same month
      beg: '2025-01-10',
    };

    const sanitized = sanitizeMonthlyScheduleDates(schedule);
    expect(sanitized.dts).toEqual([10, 20]); // Should keep both (not at month boundaries)
  });

  it('should not modify weekly schedules', () => {
    const schedule: ValidatedBackupSchedule = {
      amt: 5000,
      rep: true,
      weekly: true,
      evy: 1,
      dys: [2, 4, 6],
      beg: '2025-01-13',
    };

    const sanitized = sanitizeMonthlyScheduleDates(schedule);
    expect(sanitized).toEqual(schedule); // Should be unchanged
  });

  it('should not modify single-date monthly schedules', () => {
    const schedule: ValidatedBackupSchedule = {
      amt: 10000,
      rep: true,
      weekly: false,
      evy: 1,
      dts: [15],
      beg: '2025-01-15',
    };

    const sanitized = sanitizeMonthlyScheduleDates(schedule);
    expect(sanitized).toEqual(schedule); // Should be unchanged
  });
});
