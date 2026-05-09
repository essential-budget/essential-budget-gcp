import { describe, it, expect } from 'vitest';
import {
  getYearsForDateRange,
  formatYearsForDisplay,
  buildYearLoadingMessage,
  isDateInRange,
  getYearFromCreatedAt,
} from './yearRangeUtils';

describe('yearRangeUtils', () => {
  describe('getYearsForDateRange', () => {
    it('should return single year for date range within same year', () => {
      const start = new Date('2025-03-01T12:00:00');
      const end = new Date('2025-04-01T12:00:00');
      expect(getYearsForDateRange(start, end)).toEqual([2025]);
    });

    it('should return multiple years for range spanning two years', () => {
      const start = new Date('2025-12-28T12:00:00');
      const end = new Date('2026-01-04T12:00:00');
      expect(getYearsForDateRange(start, end)).toEqual([2025, 2026]);
    });

    it('should return multiple years for range spanning three years', () => {
      const start = new Date('2024-06-01T12:00:00');
      const end = new Date('2026-06-01T12:00:00');
      expect(getYearsForDateRange(start, end)).toEqual([2024, 2025, 2026]);
    });

    it('should handle end date being exclusive (last day of year)', () => {
      // End date is Jan 1, 2026 (exclusive), so actual last day is Dec 31, 2025
      const start = new Date('2025-12-01T12:00:00');
      const end = new Date('2026-01-01T12:00:00');
      expect(getYearsForDateRange(start, end)).toEqual([2025]);
    });

    it('should return single year when start and end are same day', () => {
      // Single day range - end is exclusive so this is a 0-day range edge case
      // The function subtracts 1 day from end, so this tests edge behavior
      const start = new Date('2025-06-15T12:00:00');
      const end = new Date('2025-06-16T12:00:00');
      expect(getYearsForDateRange(start, end)).toEqual([2025]);
    });

    it('should handle full year range', () => {
      const start = new Date('2025-01-01T12:00:00');
      const end = new Date('2026-01-01T12:00:00');
      expect(getYearsForDateRange(start, end)).toEqual([2025]);
    });
  });

  describe('formatYearsForDisplay', () => {
    it('should return empty string for empty array', () => {
      expect(formatYearsForDisplay([])).toBe('');
    });

    it('should return single year as string', () => {
      expect(formatYearsForDisplay([2025])).toBe('2025');
    });

    it('should return range for two years', () => {
      expect(formatYearsForDisplay([2025, 2026])).toBe('2025-2026');
    });

    it('should return range for multiple years', () => {
      expect(formatYearsForDisplay([2024, 2025, 2026])).toBe('2024-2026');
    });

    it('should sort years before formatting', () => {
      expect(formatYearsForDisplay([2026, 2024, 2025])).toBe('2024-2026');
    });

    it('should handle non-consecutive years by showing min-max', () => {
      expect(formatYearsForDisplay([2020, 2025])).toBe('2020-2025');
    });
  });

  describe('buildYearLoadingMessage', () => {
    it('says "history" for past years', () => {
      expect(buildYearLoadingMessage([2024], 2026)).toBe(
        'Loading history for 2024...',
      );
    });

    it('says "history" for the current year', () => {
      expect(buildYearLoadingMessage([2026], 2026)).toBe(
        'Loading history for 2026...',
      );
    });

    it('says "projections" when all years are strictly after the current year', () => {
      expect(buildYearLoadingMessage([2027], 2026)).toBe(
        'Loading projections for 2027...',
      );
      expect(buildYearLoadingMessage([2028, 2029], 2026)).toBe(
        'Loading projections for 2028-2029...',
      );
    });

    it('says "history and projections" for ranges that span past/current and future', () => {
      expect(buildYearLoadingMessage([2026, 2027], 2026)).toBe(
        'Loading history and projections for 2026-2027...',
      );
      expect(buildYearLoadingMessage([2025, 2027], 2026)).toBe(
        'Loading history and projections for 2025-2027...',
      );
    });

    it('says "history" for ranges entirely in the past or current year', () => {
      expect(buildYearLoadingMessage([2024, 2025], 2026)).toBe(
        'Loading history for 2024-2025...',
      );
      expect(buildYearLoadingMessage([2025, 2026], 2026)).toBe(
        'Loading history for 2025-2026...',
      );
    });

    it('sorts unsorted year arrays before deciding past vs future', () => {
      expect(buildYearLoadingMessage([2028, 2027], 2026)).toBe(
        'Loading projections for 2027-2028...',
      );
      expect(buildYearLoadingMessage([2027, 2025], 2026)).toBe(
        'Loading history and projections for 2025-2027...',
      );
    });
  });

  describe('isDateInRange', () => {
    it('should return true for date within range', () => {
      const date = new Date('2025-06-15T12:00:00');
      const start = new Date('2025-06-01T12:00:00');
      const end = new Date('2025-07-01T12:00:00');
      expect(isDateInRange(date, start, end)).toBe(true);
    });

    it('should return true for date at start of range (inclusive)', () => {
      const date = new Date('2025-06-01T12:00:00');
      const start = new Date('2025-06-01T12:00:00');
      const end = new Date('2025-07-01T12:00:00');
      expect(isDateInRange(date, start, end)).toBe(true);
    });

    it('should return false for date at end of range (exclusive)', () => {
      const date = new Date('2025-07-01T12:00:00');
      const start = new Date('2025-06-01T12:00:00');
      const end = new Date('2025-07-01T12:00:00');
      expect(isDateInRange(date, start, end)).toBe(false);
    });

    it('should return false for date before range', () => {
      const date = new Date('2025-05-31T12:00:00');
      const start = new Date('2025-06-01T12:00:00');
      const end = new Date('2025-07-01T12:00:00');
      expect(isDateInRange(date, start, end)).toBe(false);
    });

    it('should return false for date after range', () => {
      const date = new Date('2025-07-02T12:00:00');
      const start = new Date('2025-06-01T12:00:00');
      const end = new Date('2025-07-01T12:00:00');
      expect(isDateInRange(date, start, end)).toBe(false);
    });

    it('should handle dates at different times of day consistently', () => {
      // All these should normalize to the same day
      const dateEarly = new Date('2025-06-15T00:00:00');
      const dateLate = new Date('2025-06-15T23:59:59');
      const start = new Date('2025-06-01T12:00:00');
      const end = new Date('2025-07-01T12:00:00');

      expect(isDateInRange(dateEarly, start, end)).toBe(true);
      expect(isDateInRange(dateLate, start, end)).toBe(true);
    });
  });

  describe('getYearFromCreatedAt', () => {
    it('should return year from Date object', () => {
      const date = new Date('2025-06-15T12:00:00');
      expect(getYearFromCreatedAt(date)).toBe(2025);
    });

    it('should return year from ISO string', () => {
      expect(getYearFromCreatedAt('2025-06-15T12:00:00.000Z')).toBe(2025);
    });

    it('should return year from date string', () => {
      expect(getYearFromCreatedAt('2025-06-15')).toBe(2025);
    });

    it('should return null for null input', () => {
      expect(getYearFromCreatedAt(null)).toBeNull();
    });

    it('should return null for undefined input', () => {
      expect(getYearFromCreatedAt(undefined)).toBeNull();
    });

    it('should return null for empty string', () => {
      // Empty string is falsy, so should return null
      expect(getYearFromCreatedAt('')).toBeNull();
    });

    it('should handle year boundary correctly', () => {
      // Dec 31 at noon UTC - should be 2025 in most timezones
      expect(getYearFromCreatedAt('2025-12-31T12:00:00.000Z')).toBe(2025);
    });
  });
});
