/**
 * DateUtils - A comprehensive date handling utility
 *
 * Provides a unified interface for handling dates across different formats and use cases,
 * with special support for:
 * - Locale-aware formatting
 * - Date ranges (day, week, month, quarter, year)
 * - ISO date string handling
 * - User input parsing
 *
 * Features:
 * - Uses native Intl.DateTimeFormat for locale-aware formatting
 * - Supports all browser-supported locales
 * - Handles RTL languages and different numeral systems
 * - Timezone-aware date handling
 */

import {
  parse,
  startOfDay,
  endOfDay,
  startOfWeek,
  endOfWeek,
  startOfMonth,
  endOfMonth,
  startOfQuarter,
  endOfQuarter,
  startOfYear,
  endOfYear,
  formatISO,
  parseISO,
  addHours,
  addDays,
  addWeeks,
  addMonths,
  addYears,
  subHours,
  subDays,
  subWeeks,
  subMonths,
  subYears,
  isAfter,
  isBefore,
  isEqual,
  differenceInDays,
  lastDayOfMonth,
  getDate,
  setDate,
} from 'date-fns';

/**
 * Time units available for the addTime method
 */
export enum TimeUnit {
  Hour = 'hour',
  Day = 'day',
  Week = 'week',
  Month = 'month',
  Year = 'year',
}

export interface DateRange {
  start: Date;
  end: Date;
}

export class DateUtils {
  /** Format used for parsing user input dates */
  private static readonly DATE_FORMAT = 'yyyy-MM-dd';

  /** Default formatter using browser's locale */
  private static readonly defaultDateTimeFormat = new Intl.DateTimeFormat(
    undefined,
    {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    },
  );

  /**
   * Gets a locale-specific date formatter
   */
  private static getFormatter(locale?: string): Intl.DateTimeFormat {
    return locale
      ? new Intl.DateTimeFormat(locale, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        })
      : this.defaultDateTimeFormat;
  }

  /**
   * Gets a date range for a specific day
   */
  static getDayDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfDay(date),
      end: endOfDay(date),
    };
  }

  /**
   * Gets a date range for a specific week
   */
  static getWeekDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfWeek(date, { weekStartsOn: 0 }), // 0 = Sunday
      end: endOfWeek(date, { weekStartsOn: 0 }),
    };
  }

  /**
   * Gets a date range for a specific month
   */
  static getMonthDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfMonth(date),
      end: endOfMonth(date),
    };
  }

  /**
   * Gets a date range for a specific quarter
   */
  static getQuarterDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfQuarter(date),
      end: endOfQuarter(date),
    };
  }

  /**
   * Gets a date range for a specific year
   */
  static getYearDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfYear(date),
      end: endOfYear(date),
    };
  }

  /**
   * Converts a Date to ISO string format
   */
  static toISO(date: Date): string {
    return formatISO(date);
  }

  /**
   * Converts an ISO string to a Date object
   */
  static fromISO(isoString: string): Date {
    return parseISO(isoString);
  }

  /**
   * Formats a date according to the user's locale or specified locale
   */
  static formatDate(date: Date, locale?: string): string {
    return this.getFormatter(locale).format(date);
  }

  /**
   * Safely formats a date string without throwing errors.
   * Returns the formatted date if valid, or a fallback string if invalid.
   */
  static formatDateSafe(
    dateString: string | null | undefined,
    fallback?: string,
    locale?: string,
  ): string {
    if (!dateString) {
      return fallback || 'Unknown date';
    }

    try {
      const date = new Date(dateString);

      // Check if date is valid
      if (isNaN(date.getTime())) {
        return fallback || dateString;
      }

      // Check for reasonable date range
      const year = date.getFullYear();
      if (year < 1900 || year > 2100) {
        return fallback || dateString;
      }

      return this.formatDate(date, locale);
    } catch (error) {
      return fallback || dateString;
    }
  }

  /**
   * Formats a date with both date and time components
   */
  static formatDateTime(value: Date | any, locale?: string): string {
    if (!value) return '';

    try {
      // Handle Date objects
      if (value instanceof Date) {
        const formatter = new Intl.DateTimeFormat(locale || 'en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true,
        });
        return formatter.format(value);
      }

      // Try to convert to Date
      const date = new Date(value);
      if (isNaN(date.getTime())) {
        return 'Invalid Date';
      }
      return this.formatDateTime(date, locale);
    } catch (error) {
      return 'Invalid Date';
    }
  }

  /**
   * Parses a date string in the standard format (yyyy-MM-dd)
   */
  static parseUserInput(dateString: string): Date {
    return parse(dateString, this.DATE_FORMAT, new Date());
  }

  /**
   * Parses a date string (yyyy-MM-dd format)
   */
  static parseDate(dateString: string): Date {
    return parse(dateString, this.DATE_FORMAT, new Date());
  }

  /**
   * Gets the difference in days between two dates
   */
  static getDaysDifference(date1: Date, date2: Date): number {
    return differenceInDays(date1, date2);
  }

  /**
   * Adds or subtracts time to/from a date
   */
  static addTime(date: Date, amount: number, unit: TimeUnit): Date {
    // Handle positive and negative amounts with appropriate functions
    if (amount >= 0) {
      // Add time based on the specified unit
      switch (unit) {
        case TimeUnit.Hour:
          return addHours(date, amount);
        case TimeUnit.Day:
          return addDays(date, amount);
        case TimeUnit.Week:
          return addWeeks(date, amount);
        case TimeUnit.Month:
          return addMonths(date, amount);
        case TimeUnit.Year:
          return addYears(date, amount);
        default:
          throw new Error(`Unsupported time unit: ${unit}`);
      }
    } else {
      // Use subtract functions for negative amounts (with absolute value)
      const absAmount = Math.abs(amount);
      switch (unit) {
        case TimeUnit.Hour:
          return subHours(date, absAmount);
        case TimeUnit.Day:
          return subDays(date, absAmount);
        case TimeUnit.Week:
          return subWeeks(date, absAmount);
        case TimeUnit.Month:
          return subMonths(date, absAmount);
        case TimeUnit.Year:
          return subYears(date, absAmount);
        default:
          throw new Error(`Unsupported time unit: ${unit}`);
      }
    }
  }

  /**
   * Compares two dates
   */
  static compare(
    date1: Date | null | undefined,
    date2: Date | null | undefined,
  ): number {
    // Handle null/undefined cases
    if (!date1 && !date2) return 0;
    if (!date1) return -1;
    if (!date2) return 1;

    if (isEqual(date1, date2)) return 0;
    return isAfter(date1, date2) ? 1 : -1;
  }

  /**
   * Checks if a date is between a start and end date
   */
  static isBetween(
    date: Date,
    start: Date,
    end: Date,
    inclusive: boolean = true,
  ): boolean {
    if (inclusive) {
      return !isBefore(date, start) && !isAfter(date, end);
    }
    return isAfter(date, start) && isBefore(date, end);
  }

  /**
   * Gets a descriptive string for a date range
   */
  static formatDateRange(range: DateRange, locale?: string): string {
    const formatter = this.getFormatter(locale);
    return `${formatter.format(range.start)} - ${formatter.format(range.end)}`;
  }

  /**
   * Gets the Unix timestamp in seconds for the start of day
   */
  static getStartOfDaySeconds(date: Date | null | undefined): number {
    if (!date) return 0;

    // Convert to local date, stripping time components
    const localStartOfDay = new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      0,
      0,
      0,
      0,
    );

    return Math.floor(localStartOfDay.getTime() / 1000);
  }

  /**
   * Converts any date input to a Date object at noon UTC.
   * Handles both YYYY-MM-DD and full ISO timestamp formats.
   * This ensures consistent date handling across timezones.
   */
  static toDateAtNoonUTC(dateInput: Date | string): Date {
    let dateString: string;

    if (typeof dateInput === 'string') {
      // Handle both YYYY-MM-DD and full ISO formats
      if (dateInput.includes('T')) {
        // Full ISO format - extract just the date part
        dateString = dateInput.split('T')[0];
      } else {
        // Already date-only format
        dateString = dateInput;
      }
    } else {
      // Date object - extract date part
      dateString = dateInput.toISOString().split('T')[0];
    }

    // Return Date object at noon UTC
    return new Date(`${dateString}T12:00:00Z`);
  }

  /**
   * Gets the last day of the month for a given date.
   * Returns the date at noon UTC to avoid timezone issues.
   */
  static getLastDayOfMonth(date: Date): Date {
    const lastDay = lastDayOfMonth(date);
    // Normalize to noon UTC to avoid timezone issues
    return this.toDateAtNoonUTC(lastDay);
  }

  /**
   * Gets the last day number of the month for a given date.
   */
  static getLastDayOfMonthNumber(date: Date): number {
    return getDate(lastDayOfMonth(date));
  }

  /**
   * Checks if a given day is the last day of its month.
   */
  static isLastDayOfMonth(date: Date): boolean {
    return getDate(date) === this.getLastDayOfMonthNumber(date);
  }

  /**
   * Sets a date to a specific day of the month, handling special case for last day.
   * Returns the date at noon UTC to avoid timezone issues.
   *
   * @param date - Base date to modify
   * @param dayOfMonth - Day to set (1-31, or 32 for last day)
   */
  static setDayOfMonth(date: Date, dayOfMonth: number): Date {
    const newDate = new Date(date);

    // Special case: 32 means last day of month
    if (dayOfMonth === 32) {
      return this.getLastDayOfMonth(newDate);
    }

    // For regular days, clamp to the last day if necessary
    const lastDay = this.getLastDayOfMonthNumber(newDate);
    const actualDay = Math.min(dayOfMonth, lastDay);

    const resultDate = setDate(newDate, actualDay);
    // Normalize to noon UTC to avoid timezone issues
    return this.toDateAtNoonUTC(resultDate);
  }

  /**
   * Determines if a day number represents the last day pattern.
   * Used for schedule processing where 32 is a special value for "last day".
   */
  static isLastDayIndicator(dayNumber: number): boolean {
    return dayNumber === 32;
  }
}
