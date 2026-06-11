import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DateUtils, TimeUnit } from './DateUtils';

describe('DateUtils', () => {
  // Store original Intl.DateTimeFormat for locale mocking
  let originalDateTimeFormat: typeof Intl.DateTimeFormat;

  beforeEach(() => {
    originalDateTimeFormat = Intl.DateTimeFormat;
  });

  afterEach(() => {
    // Restore original Intl.DateTimeFormat
    global.Intl.DateTimeFormat = originalDateTimeFormat;
  });

  /**
   * Helper to mock Intl.DateTimeFormat for a specific locale
   */
  function mockLocale(locale: string) {
    global.Intl.DateTimeFormat = function (
      _locales?: string | string[],
      options?: Intl.DateTimeFormatOptions,
    ) {
      return new originalDateTimeFormat(locale, options);
    } as any;
  }

  describe('Date Range Methods', () => {
    describe('getDayDateRange', () => {
      it('should return start and end of the same day', () => {
        const date = new Date(2025, 0, 15, 14, 30, 45); // Jan 15, 2025 2:30:45 PM
        const range = DateUtils.getDayDateRange(date);

        expect(range.start.getHours()).toBe(0);
        expect(range.start.getMinutes()).toBe(0);
        expect(range.start.getSeconds()).toBe(0);
        expect(range.start.getDate()).toBe(15);

        expect(range.end.getHours()).toBe(23);
        expect(range.end.getMinutes()).toBe(59);
        expect(range.end.getSeconds()).toBe(59);
        expect(range.end.getDate()).toBe(15);
      });
    });

    describe('getWeekDateRange', () => {
      it('should return start (Sunday) and end (Saturday) of week', () => {
        const date = new Date(2025, 0, 15); // Wednesday, Jan 15, 2025
        const range = DateUtils.getWeekDateRange(date);

        // Week should start on Sunday (Jan 12)
        expect(range.start.getDay()).toBe(0); // Sunday
        expect(range.start.getDate()).toBe(12);

        // Week should end on Saturday (Jan 18)
        expect(range.end.getDay()).toBe(6); // Saturday
        expect(range.end.getDate()).toBe(18);
      });
    });

    describe('getMonthDateRange', () => {
      it('should return start and end of month', () => {
        const date = new Date(2025, 0, 15); // Jan 15, 2025
        const range = DateUtils.getMonthDateRange(date);

        expect(range.start.getDate()).toBe(1);
        expect(range.start.getMonth()).toBe(0);

        expect(range.end.getDate()).toBe(31); // January has 31 days
        expect(range.end.getMonth()).toBe(0);
      });

      it('should handle February in leap year', () => {
        const date = new Date(2024, 1, 15); // Feb 15, 2024 (leap year)
        const range = DateUtils.getMonthDateRange(date);

        expect(range.start.getDate()).toBe(1);
        expect(range.end.getDate()).toBe(29); // Leap year
      });

      it('should handle February in non-leap year', () => {
        const date = new Date(2025, 1, 15); // Feb 15, 2025 (non-leap year)
        const range = DateUtils.getMonthDateRange(date);

        expect(range.start.getDate()).toBe(1);
        expect(range.end.getDate()).toBe(28);
      });
    });

    describe('getQuarterDateRange', () => {
      it('should return Q1 (Jan-Mar)', () => {
        const date = new Date(2025, 1, 15); // Feb 15, 2025
        const range = DateUtils.getQuarterDateRange(date);

        expect(range.start.getMonth()).toBe(0); // January
        expect(range.start.getDate()).toBe(1);

        expect(range.end.getMonth()).toBe(2); // March
        expect(range.end.getDate()).toBe(31);
      });

      it('should return Q2 (Apr-Jun)', () => {
        const date = new Date(2025, 4, 15); // May 15, 2025
        const range = DateUtils.getQuarterDateRange(date);

        expect(range.start.getMonth()).toBe(3); // April
        expect(range.end.getMonth()).toBe(5); // June
      });

      it('should return Q3 (Jul-Sep)', () => {
        const date = new Date(2025, 7, 15); // Aug 15, 2025
        const range = DateUtils.getQuarterDateRange(date);

        expect(range.start.getMonth()).toBe(6); // July
        expect(range.end.getMonth()).toBe(8); // September
      });

      it('should return Q4 (Oct-Dec)', () => {
        const date = new Date(2025, 10, 15); // Nov 15, 2025
        const range = DateUtils.getQuarterDateRange(date);

        expect(range.start.getMonth()).toBe(9); // October
        expect(range.end.getMonth()).toBe(11); // December
      });
    });

    describe('getYearDateRange', () => {
      it('should return start and end of year', () => {
        const date = new Date(2025, 6, 15); // Jul 15, 2025
        const range = DateUtils.getYearDateRange(date);

        expect(range.start.getMonth()).toBe(0); // January
        expect(range.start.getDate()).toBe(1);

        expect(range.end.getMonth()).toBe(11); // December
        expect(range.end.getDate()).toBe(31);
        expect(range.end.getFullYear()).toBe(2025);
      });
    });
  });

  describe('Conversion Methods', () => {
    describe('toISO', () => {
      it('should convert date to ISO string', () => {
        const date = new Date(2025, 0, 15, 10, 30, 45);
        const iso = DateUtils.toISO(date);

        expect(iso).toMatch(/2025-01-15T/);
      });
    });

    describe('fromISO', () => {
      it('should parse ISO string to date', () => {
        const iso = '2025-01-15T10:30:45.000Z';
        const date = DateUtils.fromISO(iso);

        expect(date).toBeInstanceOf(Date);
        expect(date.getFullYear()).toBe(2025);
        expect(date.getMonth()).toBe(0);
        expect(date.getDate()).toBe(15);
      });

      it('should handle date-only ISO strings', () => {
        const iso = '2025-01-15';
        const date = DateUtils.fromISO(iso);

        expect(date).toBeInstanceOf(Date);
        expect(date.getFullYear()).toBe(2025);
        expect(date.getMonth()).toBe(0);
        expect(date.getDate()).toBe(15);
      });
    });
  });

  describe('Calculation Methods', () => {
    describe('getDaysDifference', () => {
      it('should calculate difference in days', () => {
        const date1 = new Date(2025, 0, 15);
        const date2 = new Date(2025, 0, 20);

        // getDaysDifference returns date2 - date1
        expect(DateUtils.getDaysDifference(date1, date2)).toBe(-5);
        expect(DateUtils.getDaysDifference(date2, date1)).toBe(5);
      });

      it('should handle same day', () => {
        const date = new Date(2025, 0, 15);
        expect(DateUtils.getDaysDifference(date, date)).toBe(0);
      });

      it('should handle month boundaries', () => {
        const date1 = new Date(2025, 0, 30); // Jan 30
        const date2 = new Date(2025, 1, 3); // Feb 3

        // Returns date2 - date1
        expect(DateUtils.getDaysDifference(date1, date2)).toBe(-4);
      });
    });

    describe('addTime', () => {
      it('should add days', () => {
        const date = new Date(2025, 0, 15);
        const result = DateUtils.addTime(date, 5, TimeUnit.Day);

        expect(result.getDate()).toBe(20);
        expect(result.getMonth()).toBe(0);
      });

      it('should add weeks', () => {
        const date = new Date(2025, 0, 15);
        const result = DateUtils.addTime(date, 2, TimeUnit.Week);

        expect(result.getDate()).toBe(29);
      });

      it('should add months', () => {
        const date = new Date(2025, 0, 15);
        const result = DateUtils.addTime(date, 3, TimeUnit.Month);

        expect(result.getMonth()).toBe(3); // April
        expect(result.getDate()).toBe(15);
      });

      it('should add years', () => {
        const date = new Date(2025, 0, 15);
        const result = DateUtils.addTime(date, 2, TimeUnit.Year);

        expect(result.getFullYear()).toBe(2027);
        expect(result.getMonth()).toBe(0);
        expect(result.getDate()).toBe(15);
      });

      it('should subtract with negative amounts', () => {
        const date = new Date(2025, 0, 15);
        const result = DateUtils.addTime(date, -5, TimeUnit.Day);

        expect(result.getDate()).toBe(10);
      });

      it('should handle month overflow', () => {
        const date = new Date(2025, 0, 31); // Jan 31
        const result = DateUtils.addTime(date, 1, TimeUnit.Month);

        // Feb doesn't have 31 days, should adjust to last day of Feb
        expect(result.getMonth()).toBe(1); // February
        expect(result.getDate()).toBeLessThanOrEqual(29);
      });
    });
  });

  describe('Comparison Methods', () => {
    describe('compare', () => {
      it('should return -1 when date1 is before date2', () => {
        const date1 = new Date(2025, 0, 15);
        const date2 = new Date(2025, 0, 20);

        expect(DateUtils.compare(date1, date2)).toBe(-1);
      });

      it('should return 1 when date1 is after date2', () => {
        const date1 = new Date(2025, 0, 20);
        const date2 = new Date(2025, 0, 15);

        expect(DateUtils.compare(date1, date2)).toBe(1);
      });

      it('should return 0 when dates are equal', () => {
        const date1 = new Date(2025, 0, 15, 10, 30, 0);
        const date2 = new Date(2025, 0, 15, 10, 30, 0);

        expect(DateUtils.compare(date1, date2)).toBe(0);
      });

      it('should handle null dates', () => {
        const date = new Date(2025, 0, 15);

        expect(DateUtils.compare(null, date)).toBe(-1);
        expect(DateUtils.compare(date, null)).toBe(1);
        expect(DateUtils.compare(null, null)).toBe(0);
      });
    });

    describe('isBetween', () => {
      it('should return true when date is between range', () => {
        const date = new Date(2025, 0, 15);
        const start = new Date(2025, 0, 10);
        const end = new Date(2025, 0, 20);

        expect(DateUtils.isBetween(date, start, end)).toBe(true);
      });

      it('should return false when date is before range', () => {
        const date = new Date(2025, 0, 5);
        const start = new Date(2025, 0, 10);
        const end = new Date(2025, 0, 20);

        expect(DateUtils.isBetween(date, start, end)).toBe(false);
      });

      it('should return false when date is after range', () => {
        const date = new Date(2025, 0, 25);
        const start = new Date(2025, 0, 10);
        const end = new Date(2025, 0, 20);

        expect(DateUtils.isBetween(date, start, end)).toBe(false);
      });

      it('should include boundaries', () => {
        const start = new Date(2025, 0, 10);
        const end = new Date(2025, 0, 20);

        expect(DateUtils.isBetween(start, start, end)).toBe(true);
        expect(DateUtils.isBetween(end, start, end)).toBe(true);
      });
    });
  });

  describe('Date Utility Methods', () => {
    describe('toDateAtNoon', () => {
      it('should convert date to noon in local timezone', () => {
        const date = new Date(2025, 0, 15, 14, 30, 45);
        const noon = DateUtils.toDateAtNoon(date);

        // Should be noon in local timezone (not UTC)
        expect(noon.getHours()).toBe(12);
        expect(noon.getMinutes()).toBe(0);
        expect(noon.getSeconds()).toBe(0);
        expect(noon.getMilliseconds()).toBe(0);
        // Should preserve the same local date
        expect(noon.getDate()).toBe(15);
        expect(noon.getMonth()).toBe(0);
      });

      it('should parse ISO string to noon in local timezone', () => {
        const noon = DateUtils.toDateAtNoon('2025-01-15');

        // Should be noon in local timezone (not UTC)
        expect(noon.getHours()).toBe(12);
        expect(noon.getDate()).toBe(15);
      });

      it('should handle timezone parameter', () => {
        const noon = DateUtils.toDateAtNoon('2025-01-15', 'America/New_York');

        expect(noon).toBeInstanceOf(Date);
        // Timezone parameter adjusts the noon time from local to UTC
        // America/New_York is UTC-5, so noon EST = 5pm UTC (17:00)
        expect(noon.getUTCHours()).toBe(17);
      });
    });

    describe('getLastDayOfMonth', () => {
      it('should return last day of January', () => {
        const date = new Date(2025, 0, 15);
        const lastDay = DateUtils.getLastDayOfMonth(date);

        expect(lastDay.getDate()).toBe(31);
        expect(lastDay.getMonth()).toBe(0);
      });

      it('should return last day of February (non-leap year)', () => {
        const date = new Date(2025, 1, 15);
        const lastDay = DateUtils.getLastDayOfMonth(date);

        expect(lastDay.getDate()).toBe(28);
        expect(lastDay.getMonth()).toBe(1);
      });

      it('should return last day of February (leap year)', () => {
        const date = new Date(2024, 1, 15);
        const lastDay = DateUtils.getLastDayOfMonth(date);

        expect(lastDay.getDate()).toBe(29);
        expect(lastDay.getMonth()).toBe(1);
      });
    });

    describe('getLastDayOfMonthNumber', () => {
      it('should return 31 for January', () => {
        const date = new Date(2025, 0, 15);
        expect(DateUtils.getLastDayOfMonthNumber(date)).toBe(31);
      });

      it('should return 28 for February (non-leap)', () => {
        const date = new Date(2025, 1, 15);
        expect(DateUtils.getLastDayOfMonthNumber(date)).toBe(28);
      });

      it('should return 29 for February (leap year)', () => {
        const date = new Date(2024, 1, 15);
        expect(DateUtils.getLastDayOfMonthNumber(date)).toBe(29);
      });

      it('should return 30 for April', () => {
        const date = new Date(2025, 3, 15);
        expect(DateUtils.getLastDayOfMonthNumber(date)).toBe(30);
      });
    });

    describe('isLastDayOfMonth', () => {
      it('should return true for last day of month', () => {
        expect(DateUtils.isLastDayOfMonth(new Date(2025, 0, 31))).toBe(true); // Jan 31
        expect(DateUtils.isLastDayOfMonth(new Date(2025, 1, 28))).toBe(true); // Feb 28
        expect(DateUtils.isLastDayOfMonth(new Date(2024, 1, 29))).toBe(true); // Feb 29 (leap)
      });

      it('should return false for non-last days', () => {
        expect(DateUtils.isLastDayOfMonth(new Date(2025, 0, 30))).toBe(false);
        expect(DateUtils.isLastDayOfMonth(new Date(2025, 1, 27))).toBe(false);
      });
    });

    describe('setDayOfMonth', () => {
      it('should set day of month', () => {
        const date = new Date(2025, 0, 15);
        const result = DateUtils.setDayOfMonth(date, 25);

        expect(result.getDate()).toBe(25);
        expect(result.getMonth()).toBe(0);
      });

      it('should handle day 32 as last day of month', () => {
        const date = new Date(2025, 0, 15); // January
        const result = DateUtils.setDayOfMonth(date, 32);

        expect(result.getDate()).toBe(31); // Last day of January
      });

      it('should handle day 32 for February', () => {
        const date = new Date(2025, 1, 15); // February
        const result = DateUtils.setDayOfMonth(date, 32);

        expect(result.getDate()).toBe(28); // Last day of February (non-leap)
      });

      it('should adjust invalid days to last day of month', () => {
        const date = new Date(2025, 1, 15); // February (28 days)
        const result = DateUtils.setDayOfMonth(date, 30);

        expect(result.getDate()).toBe(28); // Adjusted to last day
      });
    });

    describe('isLastDayIndicator', () => {
      it('should return true for 32', () => {
        expect(DateUtils.isLastDayIndicator(32)).toBe(true);
      });

      it('should return false for other numbers', () => {
        expect(DateUtils.isLastDayIndicator(1)).toBe(false);
        expect(DateUtils.isLastDayIndicator(15)).toBe(false);
        expect(DateUtils.isLastDayIndicator(31)).toBe(false);
      });
    });

    describe('getStartOfDaySeconds', () => {
      it('should return Unix timestamp for start of day', () => {
        const date = new Date(2025, 0, 15, 14, 30, 45);
        const seconds = DateUtils.getStartOfDaySeconds(date);

        const startOfDay = new Date(2025, 0, 15, 0, 0, 0);
        const expected = Math.floor(startOfDay.getTime() / 1000);

        expect(seconds).toBe(expected);
      });

      it('should return 0 for null date', () => {
        expect(DateUtils.getStartOfDaySeconds(null)).toBe(0);
        expect(DateUtils.getStartOfDaySeconds(undefined)).toBe(0);
      });
    });
  });

  describe('Formatting Methods', () => {
    describe('formatDate', () => {
      it('should format date with default locale', () => {
        mockLocale('en-US');
        const date = new Date(2025, 0, 15);
        const formatted = DateUtils.formatDate(date);

        expect(formatted).toContain('2025');
        expect(formatted).toContain('Jan');
      });

      it('should format date with specified locale', () => {
        const date = new Date(2025, 0, 15);
        const formatted = DateUtils.formatDate(date, 'de-DE');

        // German format should have different structure
        expect(formatted).toContain('2025');
      });
    });

    describe('formatDateSafe', () => {
      it('should format valid date string', () => {
        mockLocale('en-US');
        const result = DateUtils.formatDateSafe('2025-01-15');

        expect(result).toBeTruthy();
        expect(result).not.toBe('Unknown date');
      });

      it('should return fallback for null', () => {
        expect(DateUtils.formatDateSafe(null)).toBe('Unknown date');
        expect(DateUtils.formatDateSafe(null, 'N/A')).toBe('N/A');
      });

      it('should return fallback for invalid date', () => {
        expect(DateUtils.formatDateSafe('invalid')).toBe('invalid');
        expect(DateUtils.formatDateSafe('invalid', 'N/A')).toBe('N/A');
      });

      it('should return fallback for year out of range', () => {
        expect(DateUtils.formatDateSafe('1800-01-15')).toBe('1800-01-15');
        expect(DateUtils.formatDateSafe('2200-01-15')).toBe('2200-01-15');
      });
    });

    describe('formatDateTime', () => {
      it('should format date and time', () => {
        mockLocale('en-US');
        const date = new Date(2025, 0, 15, 14, 30, 0);
        const formatted = DateUtils.formatDateTime(date);

        expect(formatted).toContain('2025');
        expect(formatted).toMatch(/PM|AM/i);
      });

      it('should handle non-date values', () => {
        expect(DateUtils.formatDateTime('not a date')).toBe('Invalid Date');
        expect(DateUtils.formatDateTime(null)).toBe('');
      });
    });

    describe('formatDateRange', () => {
      it('should format a date range', () => {
        mockLocale('en-US');
        const range = {
          start: new Date(2025, 0, 15),
          end: new Date(2025, 0, 20),
        };
        const formatted = DateUtils.formatDateRange(range);

        expect(formatted).toContain('2025');
        expect(formatted).toContain('-');
      });
    });

    describe('formatDateForSearch', () => {
      it('should format date for search', () => {
        const date = new Date(2025, 0, 15);
        const formatted = DateUtils.formatDateForSearch(date);

        // Should contain searchable date components (uppercase)
        expect(formatted).toContain('2025');
        expect(formatted).toContain('Jan');
      });

      it('should return empty string for null', () => {
        expect(DateUtils.formatDateForSearch(null)).toBe('');
        expect(DateUtils.formatDateForSearch(undefined)).toBe('');
      });
    });
  });

  describe('Parsing Methods', () => {
    describe('parseDate', () => {
      it('should parse ISO date string', () => {
        const date = DateUtils.parseDate('2025-01-15');

        expect(date.getFullYear()).toBe(2025);
        expect(date.getMonth()).toBe(0);
        expect(date.getDate()).toBe(15);
      });
    });

    describe('parseUserInput', () => {
      it('should parse ISO date format', () => {
        const date1 = DateUtils.parseUserInput('2025-01-15');
        expect(date1.getFullYear()).toBe(2025);
        expect(date1.getMonth()).toBe(0);
      });
    });
  });

  describe('getGroupHeaderTitle', () => {
    it('should return start of month for month scope', () => {
      mockLocale('en-US');
      const date = new Date(2025, 0, 15);
      const title = DateUtils.getGroupHeaderTitle(date, 1); // Month = 1

      expect(title).toContain('Start of Month');
      expect(title).toContain('Jan');
      expect(title).toContain('2025');
    });

    it('should return start of week for week scope', () => {
      mockLocale('en-US');
      const date = new Date(2025, 0, 15); // Wednesday
      const title = DateUtils.getGroupHeaderTitle(date, 2); // Week = 2

      expect(title).toContain('Start of Week');
      expect(title).toContain('Jan');
    });

    it('should return start of year for yearly scope', () => {
      mockLocale('en-US');
      const date = new Date(2025, 6, 15); // July 15
      const title = DateUtils.getGroupHeaderTitle(date, 5); // Yearly = 5

      expect(title).toContain('Start of Year');
      expect(title).toContain('Jan');
      expect(title).toContain('2025');
    });

    it('should return empty string for None scope', () => {
      const date = new Date(2025, 0, 15);
      const title = DateUtils.getGroupHeaderTitle(date, 0); // None = 0

      expect(title).toBe('');
    });
  });
});

describe('DateUtils.formatCompactDateRange', () => {
  // Store original Intl.DateTimeFormat
  let originalDateTimeFormat: typeof Intl.DateTimeFormat;

  beforeEach(() => {
    originalDateTimeFormat = Intl.DateTimeFormat;
  });

  afterEach(() => {
    // Restore original Intl.DateTimeFormat
    global.Intl.DateTimeFormat = originalDateTimeFormat;
  });

  /**
   * Helper to mock Intl.DateTimeFormat for a specific locale
   */
  function mockLocale(locale: string) {
    global.Intl.DateTimeFormat = function (
      _locales?: string | string[],
      options?: Intl.DateTimeFormatOptions,
    ) {
      return new originalDateTimeFormat(locale, options);
    } as any;
  }

  describe('Short format', () => {
    it('should format same month range in US locale', () => {
      mockLocale('en-US');
      const start = new Date(2025, 0, 20); // Jan 20, 2025
      const end = new Date(2025, 0, 27); // Jan 27, 2025

      const result = DateUtils.formatCompactDateRange(start, end, 'short');

      // US short format: "1/20/25 - 1/27/25"
      expect(result).toMatch(/1\/20\/25\s*-\s*1\/27\/25/);
    });

    it('should format same month range in UK locale', () => {
      mockLocale('en-GB');
      const start = new Date(2025, 0, 20); // Jan 20, 2025
      const end = new Date(2025, 0, 27); // Jan 27, 2025

      const result = DateUtils.formatCompactDateRange(start, end, 'short');

      // UK short format: "20/01/2025 - 27/01/2025" (UK uses 4-digit year)
      expect(result).toMatch(/20\/01\/2025\s*-\s*27\/01\/2025/);
    });

    it('should format same month range in German locale', () => {
      mockLocale('de-DE');
      const start = new Date(2025, 0, 20); // Jan 20, 2025
      const end = new Date(2025, 0, 27); // Jan 27, 2025

      const result = DateUtils.formatCompactDateRange(start, end, 'short');

      // German short format: "20.01.25 - 27.01.25" (uses 2-digit month)
      expect(result).toMatch(/20\.01\.25\s*-\s*27\.01\.25/);
    });

    it('should format same month range in Japanese locale', () => {
      mockLocale('ja-JP');
      const start = new Date(2025, 0, 20); // Jan 20, 2025
      const end = new Date(2025, 0, 27); // Jan 27, 2025

      const result = DateUtils.formatCompactDateRange(start, end, 'short');

      // Japanese short format: "2025/01/20 - 2025/01/27"
      expect(result).toMatch(/2025\/01\/20\s*-\s*2025\/01\/27/);
    });

    it('should format different year range in US locale', () => {
      mockLocale('en-US');
      const start = new Date(2024, 11, 20); // Dec 20, 2024
      const end = new Date(2025, 0, 5); // Jan 5, 2025

      const result = DateUtils.formatCompactDateRange(start, end, 'short');

      // US short format: "12/20/24 - 1/5/25"
      expect(result).toMatch(/12\/20\/24\s*-\s*1\/5\/25/);
    });
  });

  describe('Medium format', () => {
    describe('Same month and year', () => {
      it('should format in US locale', () => {
        mockLocale('en-US');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 0, 27); // Jan 27, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // Expected: "Jan 20-27, 2025"
        expect(result).toBe('Jan 20-27, 2025');
      });

      it('should format in UK locale', () => {
        mockLocale('en-GB');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 0, 27); // Jan 27, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // Expected: "Jan 20-27, 2025"
        expect(result).toBe('Jan 20-27, 2025');
      });

      it('should format in German locale', () => {
        mockLocale('de-DE');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 0, 27); // Jan 27, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // Expected: "Jan. 20-27, 2025" (German abbreviation with period)
        expect(result).toMatch(/Jan\.?\s*20-27,\s*2025/);
      });

      it('should format in Japanese locale', () => {
        mockLocale('ja-JP');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 0, 27); // Jan 27, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // Japanese uses different month abbreviation (1月)
        // Expected format: "1月 20-27, 2025"
        expect(result).toContain('20-27');
        expect(result).toContain('2025');
      });
    });

    describe('Same year, different months', () => {
      it('should format in US locale', () => {
        mockLocale('en-US');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 1, 5); // Feb 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // Expected: "Jan 20 - Feb 5, 2025"
        expect(result).toBe('Jan 20 - Feb 5, 2025');
      });

      it('should format in UK locale', () => {
        mockLocale('en-GB');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 1, 5); // Feb 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // Expected: "Jan 20 - Feb 5, 2025"
        expect(result).toBe('Jan 20 - Feb 5, 2025');
      });

      it('should format in German locale', () => {
        mockLocale('de-DE');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 1, 5); // Feb 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // Expected: "Jan. 20 - Feb. 5, 2025" (German abbreviations with periods)
        expect(result).toMatch(/Jan\.?\s*20\s*-\s*Feb\.?\s*5,\s*2025/);
      });

      it('should format in Japanese locale', () => {
        mockLocale('ja-JP');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 1, 5); // Feb 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // Japanese uses month numbers with 月
        expect(result).toContain('20');
        expect(result).toContain('5');
        expect(result).toContain('2025');
      });
    });

    describe('Different years', () => {
      it('should format in US locale', () => {
        mockLocale('en-US');
        const start = new Date(2024, 11, 20); // Dec 20, 2024
        const end = new Date(2025, 0, 5); // Jan 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // Expected: "Dec 20, 2024 - Jan 5, 2025"
        expect(result).toMatch(/Dec\s+20,\s*2024\s*-\s*Jan\s+5,\s*2025/);
      });

      it('should format in UK locale', () => {
        mockLocale('en-GB');
        const start = new Date(2024, 11, 20); // Dec 20, 2024
        const end = new Date(2025, 0, 5); // Jan 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // UK format may be: "20 Dec 2024 - 5 Jan 2025"
        expect(result).toContain('Dec');
        expect(result).toContain('2024');
        expect(result).toContain('Jan');
        expect(result).toContain('2025');
      });

      it('should format in German locale', () => {
        mockLocale('de-DE');
        const start = new Date(2024, 11, 20); // Dec 20, 2024
        const end = new Date(2025, 0, 5); // Jan 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'medium');

        // For different years, falls back to formatDate which uses dateStyle
        // German medium format: "20. Dez. 2024 - 5. Jan. 2025"
        expect(result).toContain('2024');
        expect(result).toContain('2025');
        // The format includes the dates
        expect(result).toContain('20');
        expect(result).toContain('5');
      });
    });
  });

  describe('Long format', () => {
    describe('Same month and year', () => {
      it('should format in US locale', () => {
        mockLocale('en-US');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 0, 27); // Jan 27, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // Expected: "January 20-27, 2025"
        expect(result).toBe('January 20-27, 2025');
      });

      it('should format in UK locale', () => {
        mockLocale('en-GB');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 0, 27); // Jan 27, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // Expected: "January 20-27, 2025"
        expect(result).toBe('January 20-27, 2025');
      });

      it('should format in German locale', () => {
        mockLocale('de-DE');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 0, 27); // Jan 27, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // Expected: "Januar 20-27, 2025" (German full month name)
        expect(result).toBe('Januar 20-27, 2025');
      });

      it('should format in Japanese locale', () => {
        mockLocale('ja-JP');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 0, 27); // Jan 27, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // Japanese uses month numbers even in long format
        expect(result).toContain('20-27');
        expect(result).toContain('2025');
      });
    });

    describe('Same year, different months', () => {
      it('should format in US locale', () => {
        mockLocale('en-US');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 1, 5); // Feb 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // Expected: "January 20 - February 5, 2025"
        expect(result).toBe('January 20 - February 5, 2025');
      });

      it('should format in UK locale', () => {
        mockLocale('en-GB');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 1, 5); // Feb 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // Expected: "January 20 - February 5, 2025"
        expect(result).toBe('January 20 - February 5, 2025');
      });

      it('should format in German locale', () => {
        mockLocale('de-DE');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 1, 5); // Feb 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // Expected: "Januar 20 - Februar 5, 2025"
        expect(result).toBe('Januar 20 - Februar 5, 2025');
      });

      it('should format in French locale', () => {
        mockLocale('fr-FR');
        const start = new Date(2025, 0, 20); // Jan 20, 2025
        const end = new Date(2025, 1, 5); // Feb 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // French uses lowercase month names: "janvier 20 - février 5, 2025"
        expect(result).toBe('janvier 20 - février 5, 2025');
      });
    });

    describe('Different years', () => {
      it('should format in US locale', () => {
        mockLocale('en-US');
        const start = new Date(2024, 11, 20); // Dec 20, 2024
        const end = new Date(2025, 0, 5); // Jan 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // Expected: "December 20, 2024 - January 5, 2025"
        expect(result).toMatch(
          /December\s+20,\s*2024\s*-\s*January\s+5,\s*2025/,
        );
      });

      it('should format in UK locale', () => {
        mockLocale('en-GB');
        const start = new Date(2024, 11, 20); // Dec 20, 2024
        const end = new Date(2025, 0, 5); // Jan 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // UK long format: "20 December 2024 - 5 January 2025"
        expect(result).toContain('December');
        expect(result).toContain('2024');
        expect(result).toContain('January');
        expect(result).toContain('2025');
      });

      it('should format in German locale', () => {
        mockLocale('de-DE');
        const start = new Date(2024, 11, 20); // Dec 20, 2024
        const end = new Date(2025, 0, 5); // Jan 5, 2025

        const result = DateUtils.formatCompactDateRange(start, end, 'long');

        // German: "Dezember 20, 2024 - Januar 5, 2025"
        expect(result).toContain('Dezember');
        expect(result).toContain('2024');
        expect(result).toContain('Januar');
        expect(result).toContain('2025');
      });
    });
  });

  describe('Default format', () => {
    it('should default to short format when formatType is not provided', () => {
      mockLocale('en-US');
      const start = new Date(2025, 0, 20);
      const end = new Date(2025, 0, 27);

      const result = DateUtils.formatCompactDateRange(start, end);

      // Should use short format by default
      expect(result).toMatch(/1\/20\/25\s*-\s*1\/27\/25/);
    });

    it('should default to short format when formatType is invalid', () => {
      mockLocale('en-US');
      const start = new Date(2025, 0, 20);
      const end = new Date(2025, 0, 27);

      // @ts-expect-error Testing invalid format type
      const result = DateUtils.formatCompactDateRange(start, end, 'invalid');

      // Should default to short format
      expect(result).toMatch(/1\/20\/25\s*-\s*1\/27\/25/);
    });
  });

  describe('Edge cases', () => {
    it('should handle single day range (same start and end date)', () => {
      mockLocale('en-US');
      const date = new Date(2025, 0, 20);

      const result = DateUtils.formatCompactDateRange(date, date, 'medium');

      // Same month logic applies: "Jan 20-20, 2025"
      expect(result).toBe('Jan 20-20, 2025');
    });

    it('should handle month boundary (end of month to start of next)', () => {
      mockLocale('en-US');
      const start = new Date(2025, 0, 31); // Jan 31, 2025
      const end = new Date(2025, 1, 1); // Feb 1, 2025

      const result = DateUtils.formatCompactDateRange(start, end, 'medium');

      // Different months: "Jan 31 - Feb 1, 2025"
      expect(result).toBe('Jan 31 - Feb 1, 2025');
    });

    it('should handle year boundary (end of year to start of next)', () => {
      mockLocale('en-US');
      const start = new Date(2024, 11, 31); // Dec 31, 2024
      const end = new Date(2025, 0, 1); // Jan 1, 2025

      const result = DateUtils.formatCompactDateRange(start, end, 'medium');

      // Different years: full format
      expect(result).toMatch(/Dec\s+31,\s*2024\s*-\s*Jan\s+1,\s*2025/);
    });

    it('should handle leap year date', () => {
      mockLocale('en-US');
      const start = new Date(2024, 1, 28); // Feb 28, 2024
      const end = new Date(2024, 1, 29); // Feb 29, 2024 (leap year)

      const result = DateUtils.formatCompactDateRange(start, end, 'medium');

      // Same month: "Feb 28-29, 2024"
      expect(result).toBe('Feb 28-29, 2024');
    });
  });
});

describe('getDeviceTimezone', () => {
  it('returns the device IANA timezone from the Intl API', () => {
    const expected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(DateUtils.getDeviceTimezone()).toBe(expected);
    expect(DateUtils.getDeviceTimezone().length).toBeGreaterThan(0);
  });

  it("falls back to 'UTC' when the Intl API throws", () => {
    const original = Intl.DateTimeFormat;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (Intl as any).DateTimeFormat = () => {
      throw new Error('Intl unavailable');
    };
    // getDeviceTimezone memoizes; clear the cache so the mocked Intl is
    // actually consulted (without this the test passed or failed depending
    // on whether an earlier test had already populated the cache)
    DateUtils.resetDeviceTimezoneCache();
    try {
      expect(DateUtils.getDeviceTimezone()).toBe('UTC');
    } finally {
      Intl.DateTimeFormat = original;
      DateUtils.resetDeviceTimezoneCache();
    }
  });
});
