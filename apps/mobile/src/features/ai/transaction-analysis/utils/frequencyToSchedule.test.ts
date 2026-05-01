import { describe, it, expect } from 'vitest';
import { frequencyToSchedule } from './frequencyToSchedule';

const monthDay = (d: Date) => d.getUTCDate();
const yyyyMmDd = (d: Date) => d.toISOString().split('T')[0];

describe('frequencyToSchedule — beg always aligned with the schedule pattern', () => {
  describe('monthly on the 1st', () => {
    it('snaps beg forward to the next 1st when today is mid-month', () => {
      // Today is Apr 30 — not the 1st.
      const today = new Date(Date.UTC(2026, 3, 30, 12));
      const result = frequencyToSchedule('monthly', 1605, today);

      expect(result.dts).toEqual([1]);
      expect(monthDay(result.beg)).toBe(1);
      // Should land on the next available 1st: May 1, 2026.
      expect(yyyyMmDd(result.beg)).toBe('2026-05-01');
    });

    it('keeps beg on the 1st when today is already the 1st', () => {
      const today = new Date(Date.UTC(2026, 3, 1, 12));
      const result = frequencyToSchedule('monthly', 1000, today);

      expect(yyyyMmDd(result.beg)).toBe('2026-04-01');
    });
  });

  describe('semi-monthly on the 1st and 15th', () => {
    it('snaps beg forward to the next 15th when today is between the 2nd and 14th', () => {
      const today = new Date(Date.UTC(2026, 3, 10, 12));
      const result = frequencyToSchedule('semi_monthly', 500, today);

      expect(result.dts).toEqual([1, 15]);
      expect(yyyyMmDd(result.beg)).toBe('2026-04-15');
    });

    it('snaps beg forward to the next 1st when today is after the 15th', () => {
      const today = new Date(Date.UTC(2026, 3, 20, 12));
      const result = frequencyToSchedule('semi_monthly', 500, today);

      expect(yyyyMmDd(result.beg)).toBe('2026-05-01');
    });
  });

  describe('weekly', () => {
    it('snaps beg forward to a day matching the dys pattern', () => {
      // Default weekly maps to dys: [2] (Monday in this schema's 1=Sun..7=Sat convention).
      // 2026-04-30 is a Thursday — should snap forward to Monday 2026-05-04.
      const today = new Date(Date.UTC(2026, 3, 30, 12));
      const result = frequencyToSchedule('weekly', 100, today);

      expect(result.weekly).toBe(true);
      expect(result.dys).toEqual([2]);
      expect(result.beg.getUTCDay()).toBe(1); // JS: Monday = 1
    });
  });

  describe('quarterly on the 1st', () => {
    it('produces a beg landing on the 1st of a month aligned to a 3-month cadence', () => {
      const today = new Date(Date.UTC(2026, 3, 30, 12));
      const result = frequencyToSchedule('quarterly', 9999, today);

      expect(result.dts).toEqual([1]);
      expect(result.evy).toBe(3);
      expect(monthDay(result.beg)).toBe(1);
    });
  });

  describe('amount handling', () => {
    it('takes the absolute value and rounds to integer cents', () => {
      const today = new Date(Date.UTC(2026, 3, 1, 12));
      expect(frequencyToSchedule('monthly', -1605.49, today).amt).toBe(1605);
      expect(frequencyToSchedule('monthly', 1605.5, today).amt).toBe(1606);
    });
  });
});
