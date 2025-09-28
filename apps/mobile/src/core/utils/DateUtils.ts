/**
 * DateUtils - A comprehensive date handling utility for web applications
 *
 * Provides a unified interface for handling dates across different formats and use cases,
 * with special support for:
 * - Firebase Timestamp conversions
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
 * - Firebase Timestamp integration
 *
 * @example
 * Basic usage in a React component:
 * ```tsx
 * function TransactionDate({ date }: { date: Date }) {
 *   return (
 *     <IonText>
 *       {DateUtils.formatDate(date)}
 *     </IonText>
 *   );
 * }
 * ```
 *
 * @example
 * Using with Firebase Timestamps:
 * ```tsx
 * function TransactionList({ transactions }: { transactions: QueryDocumentSnapshot[] }) {
 *   return (
 *     <IonList>
 *       {transactions.map(doc => {
 *         const data = doc.data();
 *         return (
 *           <IonItem key={doc.id}>
 *             <IonLabel>
 *               {DateUtils.formatTimestamp(data.date)}
 *             </IonLabel>
 *           </IonItem>
 *         );
 *       })}
 *     </IonList>
 *   );
 * }
 * ```
 *
 * @example
 * Date range handling:
 * ```tsx
 * function MonthlyReport() {
 *   const range = DateUtils.getMonthDateRange();
 *   return (
 *     <IonCard>
 *       <IonCardHeader>
 *         <IonCardTitle>
 *           Report for {DateUtils.formatDate(range.start)} - {DateUtils.formatDate(range.end)}
 *         </IonCardTitle>
 *       </IonCardHeader>
 *     </IonCard>
 *   );
 * }
 * ```
 */

import { PlannerHeaderType } from '@/features/budget-tracker/types';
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
import {
  Timestamp,
  serverTimestamp, // Add this import
} from 'firebase/firestore';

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

export interface TimestampRange {
  start: Timestamp;
  end: Timestamp;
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
   * @param locale - Optional locale string (e.g., 'en-US', 'ja-JP')
   * @returns Intl.DateTimeFormat instance for the specified locale
   *
   * @example
   * ```ts
   * // Internal usage
   * const formatter = DateUtils['getFormatter']('fr-FR');
   * const formatted = formatter.format(new Date());
   * ```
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
   * Converts a DateRange to a TimestampRange
   * @param range - DateRange object
   * @returns Equivalent TimestampRange
   *
   * @example
   * ```ts
   * // Internal usage
   * const dateRange = DateUtils.getMonthDateRange();
   * const timestampRange = DateUtils['dateRangeToTimestampRange'](dateRange);
   * ```
   */
  private static dateRangeToTimestampRange(range: DateRange): TimestampRange {
    return {
      start: DateUtils.toTimestamp(range.start),
      end: DateUtils.toTimestamp(range.end),
    };
  }

  // Add this new method to DateUtils class
  /**
   * Gets a server timestamp for use in Firestore documents
   * @returns Firestore server timestamp
   *
   * @example
   * ```typescript
   * const doc = {
   *   createdAt: DateUtils.getServerTimestamp(),
   *   updatedAt: DateUtils.getServerTimestamp()
   * };
   * await setDoc(docRef, doc);
   * ```
   */
  static getServerTimestamp(): Timestamp {
    return serverTimestamp() as unknown as Timestamp;
  }

  /**
   * Gets a timestamp from the client's local time.
   * Useful for mocks.
   */
  static getClientTimestamp(): Timestamp {
    return this.toTimestamp(new Date());
  }

  static isTimestamp(value: any): value is Timestamp {
    return (
      value &&
      typeof value === 'object' &&
      'toDate' in value &&
      'toMillis' in value &&
      'seconds' in value &&
      'nanoseconds' in value
    );
  }

  /**
   * Converts a JavaScript Date to a Firestore Timestamp
   * @param date - JavaScript Date object
   * @returns Firestore Timestamp
   *
   * @example
   * ```tsx
   * function SaveTransaction({ date, amount }: { date: Date; amount: number }) {
   *   const handleSave = async () => {
   *     await addDoc(collection(db, 'transactions'), {
   *       date: DateUtils.toTimestamp(date),
   *       amount
   *     });
   *   };
   *
   *   return (
   *     <IonButton onClick={handleSave}>Save</IonButton>
   *   );
   * }
   * ```
   */
  static toTimestamp(date: Date): Timestamp {
    return Timestamp.fromDate(date);
  }

  /**
   * Converts a Firestore Timestamp to a JavaScript Date
   * @param timestamp - Firestore Timestamp
   * @returns JavaScript Date
   *
   * @example
   * ```tsx
   * function TransactionDate({ timestamp }: { timestamp: Timestamp }) {
   *   const date = DateUtils.fromTimestamp(timestamp);
   *
   *   return (
   *     <IonDatetime
   *       value={DateUtils.toISO(date)}
   *       onIonChange={e => {
   *         if (e.detail.value) {
   *           const newDate = DateUtils.fromISO(e.detail.value);
   *           // Handle date change...
   *         }
   *       }}
   *     />
   *   );
   * }
   * ```
   */
  static fromTimestamp(timestamp: Timestamp): Date {
    return timestamp.toDate();
  }

  /**
   * Gets a date range for a specific day
   * @param date - Optional date to get range for (defaults to current date)
   * @returns DateRange for the specified day
   *
   * @example
   * ```tsx
   * function DailyTransactions({ date = new Date() }) {
   *   const range = DateUtils.getDayDateRange(date);
   *   const q = query(
   *     collection(db, 'transactions'),
   *     where('date', '>=', DateUtils.toTimestamp(range.start)),
   *     where('date', '<=', DateUtils.toTimestamp(range.end))
   *   );
   *
   *   // Use query...
   * }
   * ```
   */
  static getDayDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfDay(date),
      end: endOfDay(date),
    };
  }

  /**
   * Gets a timestamp range for a specific day
   * @param date - Optional date to get range for (defaults to current date)
   * @returns TimestampRange for the specified day
   *
   * @example
   * ```tsx
   * function DailyReport() {
   *   const range = DateUtils.getDayTimestampRange();
   *   const q = query(
   *     collection(db, 'transactions'),
   *     where('date', '>=', range.start),
   *     where('date', '<=', range.end)
   *   );
   *
   *   // Use query...
   * }
   * ```
   */
  static getDayTimestampRange(date?: Date): TimestampRange {
    return this.dateRangeToTimestampRange(this.getDayDateRange(date));
  }

  /**
   * Gets a date range for a specific week
   * @param date - Optional date to get week range for (defaults to current date)
   * @returns DateRange for the week containing the specified date
   *
   * @example
   * ```tsx
   * function WeekSelector() {
   *   const [selectedDate, setSelectedDate] = useState(new Date());
   *   const range = DateUtils.getWeekDateRange(selectedDate);
   *
   *   return (
   *     <IonItem>
   *       <IonLabel>
   *         Week: {DateUtils.formatDate(range.start)} - {DateUtils.formatDate(range.end)}
   *       </IonLabel>
   *     </IonItem>
   *   );
   * }
   * ```
   */
  static getWeekDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfWeek(date, { weekStartsOn: 0 }), // 0 = Sunday
      end: endOfWeek(date, { weekStartsOn: 0 }),
    };
  }

  /**
   * Gets a timestamp range for a specific week
   * @param date - Optional date to get week range for (defaults to current date)
   * @returns TimestampRange for the week containing the specified date
   *
   * @example
   * ```tsx
   * function WeeklyTransactions() {
   *   const range = DateUtils.getWeekTimestampRange();
   *   const q = query(
   *     collection(db, 'transactions'),
   *     where('date', '>=', range.start),
   *     where('date', '<=', range.end)
   *   );
   *
   *   // Use query...
   * }
   * ```
   */
  static getWeekTimestampRange(date?: Date): TimestampRange {
    return this.dateRangeToTimestampRange(this.getWeekDateRange(date));
  }

  /**
   * Gets a date range for a specific month
   * @param date - Optional date to get month range for (defaults to current date)
   * @returns DateRange for the month containing the specified date
   *
   * @example
   * ```tsx
   * function MonthPicker() {
   *   const [selectedDate, setSelectedDate] = useState(new Date());
   *   const range = DateUtils.getMonthDateRange(selectedDate);
   *
   *   return (
   *     <IonDatetime
   *       presentation="month-year"
   *       value={DateUtils.toISO(selectedDate)}
   *       onIonChange={e => {
   *         if (e.detail.value) {
   *           setSelectedDate(DateUtils.fromISO(e.detail.value));
   *         }
   *       }}
   *     />
   *   );
   * }
   * ```
   */
  static getMonthDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfMonth(date),
      end: endOfMonth(date),
    };
  }

  /**
   * Gets a timestamp range for a specific month
   * @param date - Optional date to get month range for (defaults to current date)
   * @returns TimestampRange for the month containing the specified date
   *
   * @example
   * ```tsx
   * function MonthlyReport() {
   *   const range = DateUtils.getMonthTimestampRange();
   *   const q = query(
   *     collection(db, 'transactions'),
   *     where('date', '>=', range.start),
   *     where('date', '<=', range.end)
   *   );
   *
   *   // Use query...
   * }
   * ```
   */
  static getMonthTimestampRange(date?: Date): TimestampRange {
    return this.dateRangeToTimestampRange(this.getMonthDateRange(date));
  }

  /**
   * Gets a date range for a specific quarter
   * @param date - Optional date to get quarter range for (defaults to current date)
   * @returns DateRange for the quarter containing the specified date
   *
   * @example
   * ```tsx
   * function QuarterlyOverview() {
   *   const range = DateUtils.getQuarterDateRange();
   *
   *   return (
   *     <IonCard>
   *       <IonCardHeader>
   *         <IonCardTitle>
   *           Quarter: {DateUtils.formatDate(range.start)} - {DateUtils.formatDate(range.end)}
   *         </IonCardTitle>
   *       </IonCardHeader>
   *     </IonCard>
   *   );
   * }
   * ```
   */
  static getQuarterDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfQuarter(date),
      end: endOfQuarter(date),
    };
  }

  /**
   * Gets a timestamp range for a specific quarter
   * @param date - Optional date to get quarter range for (defaults to current date)
   * @returns TimestampRange for the quarter containing the specified date
   *
   * @example
   * ```tsx
   * function QuarterlyReport() {
   *   const range = DateUtils.getQuarterTimestampRange();
   *   const q = query(
   *     collection(db, 'transactions'),
   *     where('date', '>=', range.start),
   *     where('date', '<=', range.end)
   *   );
   *
   *   // Use query...
   * }
   * ```
   */
  static getQuarterTimestampRange(date?: Date): TimestampRange {
    return this.dateRangeToTimestampRange(this.getQuarterDateRange(date));
  }

  /**
   * Gets a date range for a specific year
   * @param date - Optional date to get year range for (defaults to current date)
   * @returns DateRange for the year containing the specified date
   *
   * @example
   * ```tsx
   * function YearlyOverview() {
   *   const range = DateUtils.getYearDateRange();
   *
   *   return (
   *     <IonCard>
   *       <IonCardHeader>
   *         <IonCardTitle>
   *           Year: {DateUtils.formatDate(range.start)} - {DateUtils.formatDate(range.end)}
   *         </IonCardTitle>
   *       </IonCardHeader>
   *     </IonCard>
   *   );
   * }
   * ```
   */
  static getYearDateRange(date: Date = new Date()): DateRange {
    return {
      start: startOfYear(date),
      end: endOfYear(date),
    };
  }

  /**
   * Gets a timestamp range for a specific year
   * @param date - Optional date to get year range for (defaults to current date)
   * @returns TimestampRange for the year containing the specified date
   *
   * @example
   * ```tsx
   * function YearlyReport() {
   *   const range = DateUtils.getYearTimestampRange();
   *   const q = query(
   *     collection(db, 'transactions'),
   *     where('date', '>=', range.start),
   *     where('date', '<=', range.end)
   *   );
   *
   *   // Use query...
   * }
   * ```
   */
  static getYearTimestampRange(date?: Date): TimestampRange {
    return this.dateRangeToTimestampRange(this.getYearDateRange(date));
  }

  /**
   * Converts a Date to ISO string format
   * @param date - Date to convert
   * @returns ISO formatted string
   *
   * @example
   * ```tsx
   * function DatePicker({ value, onChange }: { value: Date; onChange: (date: Date) => void }) {
   *   return (
   *     <IonDatetime
   *       value={DateUtils.toISO(value)}
   *       onIonChange={e => {
   *         if (e.detail.value) {
   *           onChange(DateUtils.fromISO(e.detail.value));
   *         }
   *       }}
   *     />
   *   );
   * }
   * ```
   */
  static toISO(date: Date): string {
    return formatISO(date);
  }

  /**
   * Converts an ISO string to a Date object
   * @param isoString - ISO formatted date string
   * @returns JavaScript Date object
   *
   * @example
   * ```tsx
   * function DateDisplay({ isoString }: { isoString: string }) {
   *   const date = DateUtils.fromISO(isoString);
   *
   *   return (
   *     <IonItem>
   *       <IonLabel>{DateUtils.formatDate(date)}</IonLabel>
   *     </IonItem>
   *   );
   * }
   * ```
   */
  static fromISO(isoString: string): Date {
    return parseISO(isoString);
  }

  /**
   * Formats a date according to the user's locale or specified locale
   * @param date - Date to format
   * @param locale - Optional locale string (e.g., 'en-US', 'ja-JP')
   * @returns Formatted date string
   *
   * @example
   * ```tsx
   * function LocalizedDate({ date, locale }: { date: Date; locale?: string }) {
   *   return (
   *     <IonItem>
   *       <IonLabel>
   *         {DateUtils.formatDate(date, locale)}
   *       </IonLabel>
   *     </IonItem>
   *   );
   * }
   * ```
   *
   * @example
   * ```tsx
   * // Using in a list of transactions
   * function TransactionList({ transactions }: { transactions: Array<{ date: Date; amount: number }> }) {
   *   return (
   *     <IonList>
   *       {transactions.map((transaction, index) => (
   *         <IonItem key={index}>
   *           <IonLabel>
   *             <h2>{DateUtils.formatDate(transaction.date)}</h2>
   *             <p>{transaction.amount}</p>
   *           </IonLabel>
   *         </IonItem>
   *       ))}
   *     </IonList>
   *   );
   * }
   * ```
   */
  static formatDate(date: Date, locale?: string): string {
    return this.getFormatter(locale).format(date);
  }

  /**
   * Safely formats a date string without throwing errors.
   * Returns the formatted date if valid, or a fallback string if invalid.
   *
   * @param dateString - Date string to format
   * @param fallback - Fallback string if date is invalid (default: original string)
   * @param locale - Optional locale string (e.g., 'en-US', 'ja-JP')
   * @returns Formatted date string, or fallback if invalid
   *
   * @example
   * ```typescript
   * // Valid date
   * DateUtils.formatDateSafe('2025-09-01') // Returns: "Sep 1, 2025"
   *
   * // Invalid date
   * DateUtils.formatDateSafe('invalid') // Returns: "invalid"
   * DateUtils.formatDateSafe('invalid', 'Unknown date') // Returns: "Unknown date"
   * ```
   */
  static formatDateSafe(
    dateString: string | null | undefined,
    fallback?: string,
    locale?: string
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
   * Formats a Firestore Timestamp according to the user's locale.
   * Returns an empty string if the timestamp is null or undefined.
   *
   * @param timestamp - Firestore Timestamp to format, or null/undefined
   * @param locale - Optional locale string (e.g., 'en-US', 'ja-JP')
   * @returns Formatted date string, or empty string if no timestamp
   */
  static formatTimestamp(
    timestamp: Timestamp | null | undefined,
    locale?: string,
  ): string {
    if (!timestamp) {
      return '';
    }
    return this.formatDate(timestamp.toDate(), locale);
  }

  /**
   * Formats a date/timestamp with both date and time components
   * @param value - Date, Timestamp, or any value that can be converted to a Date
   * @param locale - Optional locale string (e.g., 'en-US', 'ja-JP')
   * @returns Formatted date and time string, or 'Invalid Date' if conversion fails
   *
   * @example
   * ```tsx
   * function ActionTime({ timestamp }: { timestamp: Timestamp }) {
   *   return (
   *     <IonText>
   *       {DateUtils.formatDateTime(timestamp)}
   *     </IonText>
   *   );
   * }
   * ```
   */
  static formatDateTime(
    value: Date | Timestamp | any,
    locale?: string,
  ): string {
    if (!value) return '';
    
    try {
      // Handle Firestore Timestamp
      if (this.isTimestamp(value)) {
        return this.formatDateTime(value.toDate(), locale);
      }
      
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
      
      // Handle other date-like objects (with toDate method)
      if (typeof value === 'object' && value.toDate) {
        return this.formatDateTime(value.toDate(), locale);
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
   * @param dateString - Date string in yyyy-MM-dd format
   * @returns JavaScript Date object
   *
   * @example
   * ```tsx
   * function DateInput({ onDateSelect }: { onDateSelect: (date: Date) => void }) {
   *   const handleChange = (e: CustomEvent) => {
   *     if (e.detail.value) {
   *       const date = DateUtils.parseUserInput(e.detail.value);
   *       onDateSelect(date);
   *     }
   *   };
   *
   *   return (
   *     <IonItem>
   *       <IonLabel>Select Date</IonLabel>
   *       <IonInput
   *         type="date"
   *         onIonChange={handleChange}
   *       />
   *     </IonItem>
   *   );
   * }
   * ```
   *
   * @example
   * ```tsx
   * // Using in a form
   * function TransactionForm() {
   *   const [date, setDate] = useState<Date>(new Date());
   *
   *   const handleSubmit = (e: React.FormEvent) => {
   *     e.preventDefault();
   *     const formData = new FormData(e.target as HTMLFormElement);
   *     const dateStr = formData.get('date') as string;
   *     const parsedDate = DateUtils.parseUserInput(dateStr);
   *     // Handle form submission...
   *   };
   *
   *   return (
   *     <form onSubmit={handleSubmit}>
   *       <IonItem>
   *         <IonLabel>Transaction Date</IonLabel>
   *         <IonInput
   *           type="date"
   *           name="date"
   *           value={DateUtils.toISO(date).split('T')[0]}
   *         />
   *       </IonItem>
   *       <IonButton type="submit">Save</IonButton>
   *     </form>
   *   );
   * }
   * ```
   */
  static parseUserInput(dateString: string): Date {
    return parse(dateString, this.DATE_FORMAT, new Date());
  }

  /**
   * Gets the difference in days between two dates or timestamps
   * @param date1 First date/timestamp
   * @param date2 Second date/timestamp
   * @returns Number of days difference
   */
  static getDaysDifference(
    date1: Date | Timestamp,
    date2: Date | Timestamp,
  ): number {
    const d1 = date1 instanceof Date ? date1 : date1.toDate();
    const d2 = date2 instanceof Date ? date2 : date2.toDate();
    return differenceInDays(d1, d2);
  }

  // Add this new method to DateUtils class
  /**
   * Adds or subtracts time to/from a date or timestamp
   * @param date Starting date/timestamp
   * @param amount Amount of time to add (positive) or subtract (negative)
   * @param unit Unit of time to add/subtract (hour, day, week, month, or year)
   * @returns Date with the specified time added/subtracted
   *
   * @example
   * ```typescript
   * // Add 2 years to a timestamp
   * const now = DateUtils.getServerTimestamp();
   * const twoYearsFromNow = DateUtils.addTime(now, 2, TimeUnit.Year);
   *
   * // Subtract 3 months from a date
   * const threeMonthsAgo = DateUtils.addTime(new Date(), -3, TimeUnit.Month);
   *
   * // Add 12 hours to a timestamp
   * const inTwelveHours = DateUtils.addTime(timestamp, 12, TimeUnit.Hour);
   * ```
   */
  static addTime(date: Date | Timestamp, amount: number, unit: TimeUnit): Date {
    // Convert Timestamp to Date if needed
    // const d = date instanceof Date ? date : date.toDate();
    const d = this.isTimestamp(date)
      ? (date as Timestamp).toDate()
      : (date as Date);
    // Handle positive and negative amounts with appropriate functions
    if (amount >= 0) {
      // Add time based on the specified unit
      switch (unit) {
        case TimeUnit.Hour:
          return addHours(d, amount);
        case TimeUnit.Day:
          return addDays(d, amount);
        case TimeUnit.Week:
          return addWeeks(d, amount);
        case TimeUnit.Month:
          return addMonths(d, amount);
        case TimeUnit.Year:
          return addYears(d, amount);
        default:
          throw new Error(`Unsupported time unit: ${unit}`);
      }
    } else {
      // Use subtract functions for negative amounts (with absolute value)
      const absAmount = Math.abs(amount);
      switch (unit) {
        case TimeUnit.Hour:
          return subHours(d, absAmount);
        case TimeUnit.Day:
          return subDays(d, absAmount);
        case TimeUnit.Week:
          return subWeeks(d, absAmount);
        case TimeUnit.Month:
          return subMonths(d, absAmount);
        case TimeUnit.Year:
          return subYears(d, absAmount);
        default:
          throw new Error(`Unsupported time unit: ${unit}`);
      }
    }
  }

  /**
   * Adds or subtracts time to/from a timestamp and returns a new timestamp
   * @param timestamp Starting timestamp
   * @param amount Amount of time to add (positive) or subtract (negative)
   * @param unit Unit of time to add/subtract (hour, day, week, month, or year)
   * @returns Timestamp with the specified time added/subtracted
   *
   * @example
   * ```typescript
   * // Add 2 years to a timestamp
   * const now = DateUtils.getServerTimestamp();
   * const twoYearsFromNow = DateUtils.addTimeToTimestamp(now, 2, TimeUnit.Year);
   *
   * // Subtract 6 months from now for a query
   * const sixMonthsAgo = DateUtils.addTimeToTimestamp(now, -6, TimeUnit.Month);
   * const query = collection(db, 'documents')
   *   .where('createdAt', '>', sixMonthsAgo);
   * ```
   */
  static addTimeToTimestamp(
    timestamp: Timestamp,
    amount: number,
    unit: TimeUnit,
  ): Timestamp {
    const date = this.addTime(timestamp, amount, unit);
    return Timestamp.fromDate(date);
  }

  /**
   * Compares two dates/timestamps
   * @param date1 First date/timestamp
   * @param date2 Second date/timestamp
   * @returns
   * - negative if date1 < date2
   * - 0 if equal
   * - positive if date1 > date2
   */
  static compare(
    date1: Date | Timestamp | null | undefined,
    date2: Date | Timestamp | null | undefined,
  ): number {
    // Handle null/undefined cases
    if (!date1 && !date2) return 0;
    if (!date1) return -1;
    if (!date2) return 1;

    const d1 = date1 instanceof Date ? date1 : date1.toDate();
    const d2 = date2 instanceof Date ? date2 : date2.toDate();

    if (isEqual(d1, d2)) return 0;
    return isAfter(d1, d2) ? 1 : -1;
  }

  /**
   * Checks if a date/timestamp is between a start and end date/timestamp
   * @param date Date to check
   * @param start Start of range
   * @param end End of range
   * @param inclusive Include start/end dates in comparison
   * @returns True if date is within range
   */
  static isBetween(
    date: Date | Timestamp,
    start: Date | Timestamp,
    end: Date | Timestamp,
    inclusive: boolean = true,
  ): boolean {
    const d = date instanceof Date ? date : date.toDate();
    const s = start instanceof Date ? start : start.toDate();
    const e = end instanceof Date ? end : end.toDate();

    if (inclusive) {
      return !isBefore(d, s) && !isAfter(d, e);
    }
    return isAfter(d, s) && isBefore(d, e);
  }

  /**
   * Ensures a value is a Firebase Timestamp
   * @param value Date, Timestamp, or ISO string to convert
   * @returns Firebase Timestamp
   */
  static ensureTimestamp(value: Date | Timestamp | string): Timestamp {
    if (this.isTimestamp(value)) {
      return value;
    }
    if (value instanceof Date) {
      return Timestamp.fromDate(value);
    }
    return Timestamp.fromDate(parseISO(value));
  }

  /**
   * Gets a descriptive string for a date range
   * @param range Date or timestamp range
   * @param locale Optional locale for formatting
   * @returns Formatted string like "Jan 1 - Jan 31, 2024"
   */
  static formatDateRange(
    range: DateRange | TimestampRange,
    locale?: string,
  ): string {
    const start = 'toDate' in range.start ? range.start.toDate() : range.start;
    const end = 'toDate' in range.end ? range.end.toDate() : range.end;

    const formatter = this.getFormatter(locale);
    return `${formatter.format(start)} - ${formatter.format(end)}`;
  }

  static getGroupHeaderTitle(date: Date, scope: PlannerHeaderType): string {
    switch (scope) {
      case PlannerHeaderType.PayPeriod:
        return `Start of Pay Period: ${DateUtils.formatDate(date)}`;

      case PlannerHeaderType.Week: {
        return `Start of Week: ${DateUtils.formatDate(startOfWeek(date, { weekStartsOn: 0 }))}`;
      }

      case PlannerHeaderType.Month: {
        return `Start of Month: ${DateUtils.formatDate(startOfMonth(date))}`;
      }

      default:
        return '';
    }
  }

  /**
   * Gets the Unix timestamp in seconds for the start of day
   * for a given Firestore timestamp, preserving the date in the user's timezone.
   * This is used for sorting events by date while maintaining their relative positions.
   */
  static getStartOfDaySeconds(timestamp: Timestamp | Date | null | undefined): number {
    if (!timestamp) return 0;

    // Convert to local date, stripping time components
    // This preserves the user's perceived date
    const date = timestamp instanceof Date ? timestamp : timestamp.toDate();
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
   * Compares two Firestore timestamps by date only (ignoring time components)
   * using an optimized comparison that avoids date object creation.
   *
   * The comparison:
   * - Returns negative if a is earlier than b
   * - Returns 0 if same day
   * - Returns positive if a is later than b
   * - Handles null/undefined by treating them as epoch (0)
   *
   * @param a - First Firestore timestamp to compare
   * @param b - Second Firestore timestamp to compare
   * @returns Difference in days as seconds, suitable for sort comparisons
   */
  static compareTimestampDates(
    a: Timestamp | null | undefined,
    b: Timestamp | null | undefined,
  ): number {
    // Get start of day seconds for each timestamp
    const aSeconds = this.getStartOfDaySeconds(a);
    const bSeconds = this.getStartOfDaySeconds(b);

    // Return the difference in seconds
    return aSeconds - bSeconds;
  }

  /**
   * Converts any date input to a Date object at noon UTC.
   * Handles both YYYY-MM-DD and full ISO timestamp formats.
   * This ensures consistent date handling across timezones.
   * 
   * @param dateInput - Date object, ISO timestamp string, or date-only string
   * @returns Date object set to noon UTC
   * 
   * @example
   * ```typescript
   * // From date-only string
   * const date1 = DateUtils.toDateAtNoonUTC('2025-01-15');
   * // Returns: Date at 2025-01-15T12:00:00Z
   * 
   * // From full ISO timestamp
   * const date2 = DateUtils.toDateAtNoonUTC('2025-01-15T08:30:00.000Z');
   * // Returns: Date at 2025-01-15T12:00:00Z
   * 
   * // From Date object
   * const date3 = DateUtils.toDateAtNoonUTC(new Date());
   * // Returns: Today's date at noon UTC
   * ```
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
   *
   * @param date - Date to get the last day for
   * @returns Last day of the month as a Date object at noon UTC
   *
   * @example
   * ```typescript
   * const feb2024 = new Date(2024, 1, 15); // Feb 15, 2024
   * const lastDay = DateUtils.getLastDayOfMonth(feb2024);
   * // Returns: Date at Feb 29, 2024 at noon UTC
   * ```
   */
  static getLastDayOfMonth(date: Date): Date {
    const lastDay = lastDayOfMonth(date);
    // Normalize to noon UTC to avoid timezone issues
    return this.toDateAtNoonUTC(lastDay);
  }

  /**
   * Gets the last day number of the month for a given date.
   *
   * @param date - Date to get the last day number for
   * @returns Last day number (28, 29, 30, or 31)
   *
   * @example
   * ```typescript
   * const feb2024 = new Date(2024, 1, 15); // Feb 15, 2024
   * const lastDayNum = DateUtils.getLastDayOfMonthNumber(feb2024);
   * // Returns: 29 (leap year)
   * ```
   */
  static getLastDayOfMonthNumber(date: Date): number {
    return getDate(lastDayOfMonth(date));
  }

  /**
   * Checks if a given day is the last day of its month.
   *
   * @param date - Date to check
   * @returns True if the date is the last day of the month
   *
   * @example
   * ```typescript
   * const jan31 = new Date(2024, 0, 31); // Jan 31, 2024
   * const isLast = DateUtils.isLastDayOfMonth(jan31);
   * // Returns: true
   * ```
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
   * @returns New Date object set to the specified day at noon UTC
   *
   * @example
   * ```typescript
   * const feb2024 = new Date(2024, 1, 15); // Feb 15, 2024
   * const lastDay = DateUtils.setDayOfMonth(feb2024, 32);
   * // Returns: Date at Feb 29, 2024 at noon UTC
   *
   * const april2024 = new Date(2024, 3, 15); // April 15, 2024
   * const day30 = DateUtils.setDayOfMonth(april2024, 31);
   * // Returns: Date at April 30, 2024 at noon UTC (clamped to last day)
   * ```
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
   *
   * @param dayNumber - Day number to check (1-32)
   * @returns True if this represents a last day pattern
   */
  static isLastDayIndicator(dayNumber: number): boolean {
    return dayNumber === 32;
  }
}
