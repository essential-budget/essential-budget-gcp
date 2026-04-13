import { describe, it, expect } from 'bun:test';
import { mapFrequencyToSchedule } from '../stream-matching';

describe('stream-matching', () => {
  describe('mapFrequencyToSchedule', () => {
    const jan15 = new Date('2026-01-15T12:00:00Z');

    it('should map WEEKLY with correct day of week', () => {
      const result = mapFrequencyToSchedule('WEEKLY', jan15, 5000);
      expect(result.amt).toBe(5000);
      expect(result.rep).toBe(true);
      expect(result.weekly).toBe(true);
      expect(result.evy).toBe(1);
      expect(result.dys).toBeDefined();
      expect(result.dys!.length).toBe(1);
    });

    it('should map BIWEEKLY with day of week (every 2 weeks)', () => {
      const result = mapFrequencyToSchedule('BIWEEKLY', jan15, 200000);
      expect(result.amt).toBe(200000);
      expect(result.rep).toBe(true);
      expect(result.weekly).toBe(true);
      expect(result.evy).toBe(2);
      expect(result.dys).toBeDefined();
      expect(result.dys!.length).toBe(1);
    });

    it('should map SEMI_MONTHLY to 1st and 15th', () => {
      const result = mapFrequencyToSchedule('SEMI_MONTHLY', jan15, 150000);
      expect(result.rep).toBe(true);
      expect(result.weekly).toBe(false);
      expect(result.evy).toBe(1);
      expect(result.dts).toEqual([1, 15]);
    });

    it('should map MONTHLY with predicted day', () => {
      const result = mapFrequencyToSchedule('MONTHLY', jan15, 9999);
      expect(result.amt).toBe(9999);
      expect(result.rep).toBe(true);
      expect(result.weekly).toBe(false);
      expect(result.evy).toBe(1);
      expect(result.dts).toEqual([15]);
    });

    it('should map ANNUALLY to every 12 months', () => {
      const result = mapFrequencyToSchedule('ANNUALLY', jan15, 12000);
      expect(result.amt).toBe(12000);
      expect(result.rep).toBe(true);
      expect(result.weekly).toBe(false);
      expect(result.evy).toBe(12);
      expect(result.dts).toEqual([15]);
    });

    it('should map UNKNOWN to one-time', () => {
      const result = mapFrequencyToSchedule('UNKNOWN', jan15, 5000);
      expect(result.amt).toBe(5000);
      expect(result.rep).toBe(false);
      expect(result.on).toBeDefined();
    });

    it('should use absolute amount value', () => {
      const result = mapFrequencyToSchedule('MONTHLY', jan15, -5000);
      expect(result.amt).toBe(5000);
    });

    it('should fallback to current date when predictedNextDate is null', () => {
      const result = mapFrequencyToSchedule('MONTHLY', null, 5000);
      expect(result.amt).toBe(5000);
      expect(result.rep).toBe(true);
      expect(result.dts).toBeDefined();
      expect(result.beg).toBeDefined();
    });

    it('should set beg date in YYYY-MM-DD format for recurring schedules', () => {
      const result = mapFrequencyToSchedule('MONTHLY', jan15, 5000);
      expect(result.beg).toBe('2026-01-15');
    });

    it('should set on date in YYYY-MM-DD format for one-time schedules', () => {
      const result = mapFrequencyToSchedule('UNKNOWN', jan15, 5000);
      expect(result.on).toBe('2026-01-15');
    });

    it('should round amount to integer', () => {
      const result = mapFrequencyToSchedule('MONTHLY', jan15, 5099.7);
      expect(result.amt).toBe(5100);
    });
  });
});
