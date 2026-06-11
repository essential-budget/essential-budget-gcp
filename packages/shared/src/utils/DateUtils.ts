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
  format,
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
  isValid,
  getYear,
  lastDayOfMonth,
  getDate,
  setDate,
} from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { PlannerHeaderType } from '../types/budget-tracker';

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

/**
 * Date format types for user preferences
 * These use the device's locale with different levels of detail:
 * - 'short': Compact numeric format (e.g., "1/15/25" in US, "15/01/25" in UK)
 * - 'medium': Abbreviated month (e.g., "Jan 15, 2025" in US, "15 Jan 2025" in UK)
 * - 'long': Full month name (e.g., "January 15, 2025" in US, "15 January 2025" in UK)
 */
export type DateFormatType = 'short' | 'medium' | 'long';

export interface DateRange {
  start: Date;
  end: Date;
}

export class DateUtils {
  /** Format used for parsing user input dates */
  private static readonly DATE_FORMAT = 'yyyy-MM-dd';

  /**
   * Get the device's IANA timezone (e.g. 'America/Denver'), falling back to
   * 'UTC' when the Intl API is unavailable. Use for X-Timezone headers and
   * anywhere the user's local timezone is needed without a settings value.
   */
  static getDeviceTimezone(): string {
    // Cached: Intl.DateTimeFormat construction is one of the slower
    // built-ins and this runs on every HTTP request (X-Timezone header) and
    // inside every date normalization (C-M2). The device timezone cannot
    // change without a reload on web; native listeners can call
    // resetDeviceTimezoneCache() if that ever matters.
    if (DateUtils.cachedDeviceTimezone !== null) {
      return DateUtils.cachedDeviceTimezone;
    }
    try {
      DateUtils.cachedDeviceTimezone =
        Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      DateUtils.cachedDeviceTimezone = 'UTC';
    }
    return DateUtils.cachedDeviceTimezone;
  }

  private static cachedDeviceTimezone: string | null = null;

  /** Test/native hook: drop the cached device timezone. */
  static resetDeviceTimezoneCache(): void {
    DateUtils.cachedDeviceTimezone = null;
  }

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
   * Gets a date formatter for the specified format type using device locale
   */
  private static getFormatterForStyle(
    formatType?: DateFormatType,
  ): Intl.DateTimeFormat {
    const dateStyle = formatType || 'short';
    return new Intl.DateTimeFormat(undefined, {
      dateStyle,
    });
  }

  /**
   * Gets a locale-specific date formatter (medium format)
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
   * Formats a date according to the user's format preference using device locale.
   *
   * Examples (US locale):
   * - 'short': "1/15/25"
   * - 'medium': "Jan 15, 2025"
   * - 'long': "January 15, 2025"
   *
   * Examples (UK locale):
   * - 'short': "15/01/25"
   * - 'medium': "15 Jan 2025"
   * - 'long': "15 January 2025"
   *
   * @param date - Date to format
   * @param formatType - Date format preference ('short', 'medium', 'long'). Defaults to 'medium'.
   * @param locale - Optional specific locale string (overrides device locale if provided)
   * @returns Formatted date string, or 'Invalid Date' if the date is not valid.
   */
  static formatDate(
    date: Date,
    formatType?: DateFormatType,
    locale?: string,
  ): string {
    if (!date || !(date instanceof Date) || isNaN(date.getTime())) {
      return 'Invalid Date';
    }

    // Validate formatType to ensure it's a valid dateStyle
    const validFormats: DateFormatType[] = ['short', 'medium', 'long'];
    const safeFormatType =
      formatType && validFormats.includes(formatType) ? formatType : 'medium';

    // If a specific locale is provided, create a locale-specific formatter
    if (locale && typeof locale === 'string' && locale.length > 0) {
      return new Intl.DateTimeFormat(locale, {
        dateStyle: safeFormatType,
      }).format(date);
    }

    // Use the style-based formatter with device locale
    return this.getFormatterForStyle(safeFormatType).format(date);
  }

  /**
   * Formats a compact date range intelligently based on user's format preference.
   * Shortens the range when dates share the same month/year.
   *
   * Examples (US locale, medium format):
   * - Same month: "Jan 20-27, 2025" (instead of "Jan 20, 2025 - Jan 27, 2025")
   * - Same year: "Jan 20 - Feb 5, 2025" (instead of "Jan 20, 2025 - Feb 5, 2025")
   * - Different years: "Dec 20, 2024 - Jan 5, 2025"
   *
   * @param startDate - Start date of the range
   * @param endDate - End date of the range
   * @param formatType - Date format preference ('short', 'medium', 'long'). Defaults to 'short'.
   */
  static formatCompactDateRange(
    startDate: Date,
    endDate: Date,
    formatType?: DateFormatType,
  ): string {
    const validFormats: DateFormatType[] = ['short', 'medium', 'long'];
    const safeFormatType =
      formatType && validFormats.includes(formatType) ? formatType : 'short';

    const startYear = startDate.getFullYear();
    const endYear = endDate.getFullYear();
    const startMonth = startDate.getMonth();
    const endMonth = endDate.getMonth();

    // For short format, just use the formatter on both dates
    if (safeFormatType === 'short') {
      return `${this.formatDate(startDate, safeFormatType)} - ${this.formatDate(endDate, safeFormatType)}`;
    }

    // For medium and long formats, use smart formatting
    const monthFormat = safeFormatType === 'long' ? 'long' : 'short';

    // Same month and year: "Jan 20-27, 2025" or "January 20-27, 2025"
    if (startYear === endYear && startMonth === endMonth) {
      const monthFormatter = new Intl.DateTimeFormat(undefined, {
        month: monthFormat,
      });
      const month = monthFormatter.format(startDate);
      return `${month} ${startDate.getDate()}-${endDate.getDate()}, ${startYear}`;
    }

    // Same year, different months: "Jan 20 - Feb 5, 2025" or "January 20 - February 5, 2025"
    if (startYear === endYear) {
      const startMonthFormatter = new Intl.DateTimeFormat(undefined, {
        month: monthFormat,
      });
      const endMonthFormatter = new Intl.DateTimeFormat(undefined, {
        month: monthFormat,
      });
      const startMonth = startMonthFormatter.format(startDate);
      const endMonth = endMonthFormatter.format(endDate);
      return `${startMonth} ${startDate.getDate()} - ${endMonth} ${endDate.getDate()}, ${startYear}`;
    }

    // Different years: "Dec 20, 2024 - Jan 5, 2025" or "December 20, 2024 - January 5, 2025"
    return `${this.formatDate(startDate, safeFormatType)} - ${this.formatDate(endDate, safeFormatType)}`;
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

      // Check if date is valid using date-fns
      if (!isValid(date)) {
        return fallback || dateString;
      }

      // Check for reasonable date range using date-fns
      const year = getYear(date);
      if (year < 1900 || year > 2100) {
        return fallback || dateString;
      }

      return this.formatDate(date, undefined, locale);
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
      if (!isValid(date)) {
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
   * Formats a Date to a YYYY-MM-DD string in local timezone.
   * Use this for API calls where date-only values are needed (e.g., DATE columns).
   * This is the inverse of parseDate().
   */
  static toDateOnlyString(date: Date): string {
    return format(date, this.DATE_FORMAT);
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
   * Converts a date from the database (UTC) to noon in the user's timezone.
   *
   * Process:
   * 1. Database stores UTC: `2025-10-12T05:17:14.823Z` (Oct 11 11:17 PM Mountain)
   * 2. Extract date in user's timezone: "2025-10-11"
   * 3. Set time to noon in that timezone: Oct 11, 12:00 PM Mountain Time
   * 4. Return Date object representing that moment
   *
   * @param dateInput - Date object or ISO string from database (UTC)
   * @param timezone - Optional IANA timezone string (e.g., 'America/Denver').
   *                   If not provided, uses the device's timezone as fallback.
   *
   * IMPORTANT: Always pass user's timezone from settings for consistent dates.
   *
   * Note: Returns noon in the USER'S TIMEZONE, not noon UTC!
   *
   * @example
   * // Database has: 2025-10-12T05:17:14.823Z (Oct 11 11:17 PM Mountain)
   * const date = DateUtils.toDateAtNoon(dbDate, 'America/Denver');
   * // Returns: Date representing Oct 11, 12:00 PM Mountain Time
   */
  static toDateAtNoon(dateInput: Date | string, timezone?: string): Date {
    // Fallback to device timezone if not provided (cached, C-M2)
    const tz = timezone || DateUtils.getDeviceTimezone();

    // If input is a plain date string (YYYY-MM-DD), parse it directly in the target timezone
    // to avoid timezone conversion issues
    if (
      typeof dateInput === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(dateInput)
    ) {
      // Plain date string - interpret it as noon in the target timezone
      return fromZonedTime(`${dateInput}T12:00:00`, tz);
    }

    // For Date objects or ISO datetime strings, convert to user's timezone first
    const date =
      typeof dateInput === 'string' ? new Date(dateInput) : dateInput;

    // Get the date as displayed in the user's timezone: "2025-10-11"
    const dateString = formatInTimeZone(date, tz, 'yyyy-MM-dd');

    // Create a date at noon in the user's timezone and convert to UTC Date object
    // fromZonedTime interprets the string as being in the given timezone
    return fromZonedTime(`${dateString}T12:00:00`, tz);
  }

  /**
   * Gets the last day of the month for a given date.
   * Returns the date at noon UTC to avoid timezone issues.
   */
  static getLastDayOfMonth(date: Date): Date {
    const lastDay = lastDayOfMonth(date);
    // Extract date string BEFORE calling toDateAtNoon to avoid timezone issues.
    // lastDayOfMonth returns midnight, which in western timezones would be
    // interpreted as the previous day when formatted with timezone conversion.
    // Pass date string directly - toDateAtNoon handles YYYY-MM-DD strings correctly.
    return this.toDateAtNoon(format(lastDay, 'yyyy-MM-dd'));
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
    return this.toDateAtNoon(resultDate);
  }

  /**
   * Determines if a day number represents the last day pattern.
   * Used for schedule processing where 32 is a special value for "last day".
   */
  static isLastDayIndicator(dayNumber: number): boolean {
    return dayNumber === 32;
  }

  /**
   * Gets a descriptive title for a date group based on the scope
   * @param date - Base date for the group
   * @param scope - Type of grouping (None, Month, Week, PayPeriod, Quarterly, Yearly)
   * @returns Formatted group title string
   */
  static getGroupHeaderTitle(date: Date, scope: number): string {
    switch (scope) {
      case PlannerHeaderType.None:
        return '';

      case PlannerHeaderType.Month: {
        const monthStart = startOfMonth(date);
        return `Start of Month: ${this.formatDate(monthStart)}`;
      }

      case PlannerHeaderType.Week: {
        const weekStart = startOfWeek(date, { weekStartsOn: 0 });
        return `Start of Week: ${this.formatDate(weekStart)}`;
      }

      case PlannerHeaderType.PayPeriod:
        return `Start of Pay Period: ${this.formatDate(date)}`;

      case PlannerHeaderType.Quarterly: {
        const quarterStart = startOfQuarter(date);
        return `Start of Quarter: ${this.formatDate(quarterStart)}`;
      }

      case PlannerHeaderType.Yearly: {
        const yearStart = startOfYear(date);
        return `Start of Year: ${this.formatDate(yearStart)}`;
      }

      default:
        return '';
    }
  }

  /**
   * Format date to searchable string for full-text search.
   * Produces multiple formats for better searchability:
   * - "2025-03-15" (ISO format)
   * - "Mar 15, 2025" (short month)
   * - "March 15, 2025" (full month)
   * - "2025", "Mar", "March" (year and month terms)
   *
   * @param date Date object or null
   * @returns Space-separated date formats, or empty string if null
   *
   * @example
   * ```typescript
   * const searchText = DateUtils.formatDateForSearch(new Date(2025, 2, 15));
   * // Returns: "2025-03-15 Mar 15, 2025 March 15, 2025 2025 Mar March"
   * ```
   */
  static formatDateForSearch(date: Date | null | undefined): string {
    if (!date) return '';

    const dateObj = date instanceof Date ? date : new Date(date);

    // Use date-fns format for all date components
    // These use local date components (not UTC) for consistent date representation
    const isoDate = format(dateObj, 'yyyy-MM-dd'); // "2025-03-15"
    const year = format(dateObj, 'yyyy'); // "2025"
    const dayNum = format(dateObj, 'd'); // "15" (no leading zero)
    const shortMonth = format(dateObj, 'MMM'); // "Mar"
    const fullMonth = format(dateObj, 'MMMM'); // "March"

    // Combine formats (all using local date via date-fns)
    return [
      isoDate, // "2025-03-15"
      `${shortMonth} ${dayNum}, ${year}`, // "Mar 15, 2025" (no leading zero)
      `${fullMonth} ${dayNum}, ${year}`, // "March 15, 2025" (no leading zero)
      year, // "2025"
      shortMonth, // "Mar"
      fullMonth, // "March"
    ].join(' ');
  }
}
