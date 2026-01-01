/**
 * Backup Data Schema
 *
 * This schema validates backup JSON data with cross-entity validation.
 * It builds on the base budget-data schema and adds refinements for data integrity.
 *
 * IMPORTANT: This file re-exports from budget-data/ for the core schemas.
 * Utility functions for date correction are defined here.
 */

import { z } from 'zod';
import { DateUtils } from '../../utils/DateUtils';

// =============================================================================
// Re-export from unified budget-data module
// =============================================================================

export {
  // Main schemas
  strictBudgetDataSchema as backupDataSchema,
  budgetDataSchema as flexibleBackupDataSchema,
  // Entity schemas
  baseBudgetSchema as backupBudgetSchema,
  baseAccountSchema as backupAccountSchema,
  baseCategorySchema as backupCategorySchema,
  baseBackupItemSchema as backupItemSchema,
  baseFullScheduleSchema as backupScheduleSchema,
  // Types
  type BaseBackupData as ValidatedBackupData,
  type BaseAccount as ValidatedBackupAccount,
  type BaseCategory as ValidatedBackupCategory,
  type BaseBackupItem as ValidatedBackupItem,
  type BaseFullSchedule as ValidatedBackupSchedule,
} from '../budget-data';

// Re-import for use in this file
import {
  strictBudgetDataSchema as backupDataSchema,
  type BaseBackupData as ValidatedBackupData,
  type BaseFullSchedule as ValidatedBackupSchedule,
  type BaseRecurringSchedule,
} from '../budget-data';

// Re-export budget type alias
export type ValidatedBackupBudget = ValidatedBackupData['budget'];

// =============================================================================
// Validation Functions
// =============================================================================

/**
 * Validation function with detailed error reporting
 */
export function validateBackupData(data: unknown): {
  success: boolean;
  data?: ValidatedBackupData;
  errors?: string[];
} {
  try {
    const validated = backupDataSchema.parse(data);
    return { success: true, data: validated };
  } catch (error) {
    if (error instanceof z.ZodError) {
      const errors = error.issues.map((issue: z.ZodIssue) => {
        const path = issue.path.join('.');
        const message = issue.message;
        return path ? `${path}: ${message}` : message;
      });
      return { success: false, errors };
    }
    return {
      success: false,
      errors: ['Unknown validation error'],
    };
  }
}

/**
 * Safe parse function for partial validation
 */
export function safeParseBackupData(data: unknown) {
  return backupDataSchema.safeParse(data);
}

// =============================================================================
// Date Conversion Utilities
// =============================================================================

/**
 * Convert JavaScript's getDay() to our schema's day numbering
 * JavaScript: 0=Sunday, 1=Monday, 2=Tuesday, ..., 6=Saturday
 * Our schema: 1=Sunday, 2=Monday, 3=Tuesday, ..., 7=Saturday
 */
function convertJsDayToSchemaDay(jsDay: number): number {
  return jsDay + 1;
}

/**
 * Convert our schema's day numbering to JavaScript's getDay()
 */
function convertSchemaDayToJsDay(schemaDay: number): number {
  return schemaDay - 1;
}

/**
 * Parse an ISO date string consistently using noon UTC
 */
function parseLocalDate(dateString: string): Date {
  return DateUtils.toDateAtNoon(dateString);
}

/**
 * Get the number of days in a given month
 */
function getDaysInMonth(year: number, month: number): number {
  const date = DateUtils.toDateAtNoon(
    `${year}-${String(month + 1).padStart(2, '0')}-01`,
  );
  return DateUtils.getLastDayOfMonthNumber(date);
}

// =============================================================================
// Schedule Occurrence Finders
// =============================================================================

/**
 * Find the next occurrence of a weekly scheduled day
 */
function findNextWeeklyOccurrence(
  currentDate: Date,
  targetDays: number[],
): Date {
  const currentJsDay = currentDate.getDay();
  const currentSchemaDay = convertJsDayToSchemaDay(currentJsDay);

  if (targetDays.includes(currentSchemaDay)) {
    return currentDate;
  }

  let minDaysToAdd = 8;

  for (const targetSchemaDay of targetDays) {
    const targetJsDay = convertSchemaDayToJsDay(targetSchemaDay);
    let daysToAdd = targetJsDay - currentJsDay;
    if (daysToAdd < 0) {
      daysToAdd += 7;
    }
    if (daysToAdd < minDaysToAdd) {
      minDaysToAdd = daysToAdd;
    }
  }

  const nextDate = new Date(currentDate);
  nextDate.setDate(nextDate.getDate() + minDaysToAdd);
  let result = DateUtils.toDateAtNoon(nextDate.toISOString());

  let resultSchemaDay = convertJsDayToSchemaDay(result.getDay());
  if (!targetDays.includes(resultSchemaDay)) {
    console.warn(
      `Date calculation mismatch. Expected day in [${targetDays.join(
        ', ',
      )}], got ${resultSchemaDay}. Retrying with day-by-day iteration...`,
    );

    const searchDate = DateUtils.toDateAtNoon(currentDate.toISOString());
    for (let daysAhead = 1; daysAhead <= 7; daysAhead++) {
      const testDate = new Date(searchDate);
      testDate.setDate(testDate.getDate() + daysAhead);
      const testResult = DateUtils.toDateAtNoon(testDate.toISOString());
      const testSchemaDay = convertJsDayToSchemaDay(testResult.getDay());

      if (targetDays.includes(testSchemaDay)) {
        result = testResult;
        resultSchemaDay = testSchemaDay;
        console.log(
          `Found matching day after ${daysAhead} days: ${
            result.toISOString().split('T')[0]
          } (day ${resultSchemaDay})`,
        );
        break;
      }
    }

    if (!targetDays.includes(resultSchemaDay)) {
      throw new Error(
        `Unable to find matching day. Current: ${
          currentDate.toISOString().split('T')[0]
        }, Target days: [${targetDays.join(', ')}]`,
      );
    }
  }

  return result;
}

/**
 * Check if a date aligns with a weekly interval pattern.
 * For "every N weeks" schedules, only dates that are a multiple of N weeks
 * from the original start date are valid.
 *
 * @param checkDate - The date to check
 * @param originalStartDate - The original schedule start date
 * @param intervalWeeks - The week interval (1=weekly, 2=biweekly, etc.)
 * @returns true if the date aligns with the interval pattern
 */
function isValidWeekForInterval(
  checkDate: Date,
  originalStartDate: Date,
  intervalWeeks: number,
): boolean {
  if (intervalWeeks <= 1) return true; // Weekly schedules - all weeks valid

  // Calculate the number of days between the dates
  const msPerDay = 24 * 60 * 60 * 1000;
  const daysDiff = Math.round(
    (checkDate.getTime() - originalStartDate.getTime()) / msPerDay,
  );

  // Convert to weeks and check if it aligns with the interval
  // A valid date is one where the week difference is a multiple of the interval
  const weeksDiff = Math.floor(daysDiff / 7);

  return weeksDiff >= 0 && weeksDiff % intervalWeeks === 0;
}

/**
 * Find the next occurrence of a weekly scheduled day, respecting the week interval.
 * For "every N weeks" schedules, finds the next valid occurrence that aligns
 * with the N-week pattern from the original start date.
 *
 * @param currentDate - The date to start searching from
 * @param targetDays - The days of week when the schedule occurs (1=Sun, 7=Sat)
 * @param intervalWeeks - The week interval (1=weekly, 2=biweekly, 10=every 10 weeks, etc.)
 * @param originalStartDate - The original schedule start date (needed for interval > 1)
 */
function findNextWeeklyOccurrenceWithInterval(
  currentDate: Date,
  targetDays: number[],
  intervalWeeks: number = 1,
  originalStartDate?: Date,
): Date {
  // For simple weekly schedules or when we don't have the original date,
  // just find the next occurrence of the target day
  if (intervalWeeks <= 1 || !originalStartDate) {
    return findNextWeeklyOccurrence(currentDate, targetDays);
  }

  // Find the next occurrence of a target day
  let candidateDate = findNextWeeklyOccurrence(currentDate, targetDays);

  // Check if it aligns with the interval pattern
  // If not, advance by weeks until we find a valid one
  const maxIterations = intervalWeeks * 52; // Safety limit (1 year of intervals)

  for (let i = 0; i < maxIterations; i++) {
    if (isValidWeekForInterval(candidateDate, originalStartDate, intervalWeeks)) {
      return candidateDate;
    }

    // Advance by 1 week and find the next target day occurrence
    const nextWeek = new Date(candidateDate);
    nextWeek.setDate(nextWeek.getDate() + 7);
    candidateDate = DateUtils.toDateAtNoon(nextWeek.toISOString());

    // Ensure we're still on a target day (should be, since we added exactly 7 days)
    const candidateSchemaDay = convertJsDayToSchemaDay(candidateDate.getDay());
    if (!targetDays.includes(candidateSchemaDay)) {
      // This shouldn't happen, but if it does, find the next target day
      candidateDate = findNextWeeklyOccurrence(candidateDate, targetDays);
    }
  }

  // Fallback: return the first candidate if we couldn't find a valid one
  console.warn(
    `Could not find valid week for interval ${intervalWeeks} after ${maxIterations} iterations. Using first candidate.`,
  );
  return findNextWeeklyOccurrence(currentDate, targetDays);
}

/**
 * Check if a month is valid based on the original schedule month and interval.
 * For quarterly (evy=3), only months that are 0, 3, 6, 9 months after the original are valid.
 * For annual (evy=12), only the same month as the original is valid.
 */
function isValidMonthForInterval(
  checkMonth: number,
  originalMonth: number,
  interval: number,
): boolean {
  if (interval <= 1) return true; // Monthly schedules - all months valid

  // Calculate if checkMonth aligns with the interval pattern
  // For example: original=2 (March), interval=3 (quarterly)
  // Valid months: 2, 5, 8, 11 (March, June, September, December)
  const monthDiff = ((checkMonth - originalMonth) % 12 + 12) % 12;
  return monthDiff % interval === 0;
}

/**
 * Find the next occurrence of a monthly scheduled date.
 * For schedules with interval > 1 (quarterly, annual), only considers valid months.
 *
 * @param currentDate - The date to start searching from
 * @param targetDates - The days of month when the schedule occurs
 * @param interval - The month interval (1=monthly, 3=quarterly, 12=annual)
 * @param originalMonth - The original schedule's month (0-11), needed for interval > 1
 */
function findNextMonthlyOccurrence(
  currentDate: Date,
  targetDates: number[],
  interval: number = 1,
  originalMonth?: number,
): Date {
  const currentDayOfMonth = currentDate.getDate();
  const currentMonth = currentDate.getMonth();
  const currentYear = currentDate.getFullYear();

  // For interval > 1, we need the original month to determine valid months
  const effectiveOriginalMonth = originalMonth ?? currentMonth;

  const daysInCurrentMonth = getDaysInMonth(currentYear, currentMonth);
  const resolvedTargetDates = targetDates.map((d) =>
    d === 32 ? daysInCurrentMonth : d,
  );

  // Check if current date is valid (only if current month aligns with interval)
  const currentMonthValid = isValidMonthForInterval(
    currentMonth,
    effectiveOriginalMonth,
    interval,
  );

  if (currentMonthValid && resolvedTargetDates.includes(currentDayOfMonth)) {
    return currentDate;
  }

  // Check remaining dates in current month (if month is valid for interval)
  if (currentMonthValid) {
    const sortedDates = [...resolvedTargetDates].sort((a, b) => a - b);
    const validDatesThisMonth = sortedDates.filter(
      (d) => d <= daysInCurrentMonth && d > currentDayOfMonth,
    );

    if (validDatesThisMonth.length > 0) {
      return DateUtils.setDayOfMonth(currentDate, validDatesThisMonth[0]);
    }
  }

  // Search future months - for annual schedules, may need to search up to 12 months
  const maxMonthsToSearch = Math.max(interval, 12) + 1;
  let checkMonth = currentMonth;
  let checkYear = currentYear;

  for (let monthsAhead = 1; monthsAhead <= maxMonthsToSearch; monthsAhead++) {
    checkMonth++;
    if (checkMonth > 11) {
      checkMonth = 0;
      checkYear++;
    }

    // Skip months that don't align with the interval
    if (
      !isValidMonthForInterval(checkMonth, effectiveOriginalMonth, interval)
    ) {
      continue;
    }

    const daysInCheckMonth = getDaysInMonth(checkYear, checkMonth);
    const resolvedDatesForMonth = targetDates.map((d) =>
      d === 32 ? daysInCheckMonth : d,
    );
    const validDatesInMonth = resolvedDatesForMonth.filter(
      (d) => d <= daysInCheckMonth,
    );

    if (validDatesInMonth.length > 0) {
      return DateUtils.toDateAtNoon(
        `${checkYear}-${String(checkMonth + 1).padStart(2, '0')}-${String(
          validDatesInMonth[0],
        ).padStart(2, '0')}`,
      );
    }
  }

  // Fallback: find next valid month after current
  let fallbackMonth = currentMonth;
  let fallbackYear = currentYear;
  for (let i = 1; i <= 12; i++) {
    fallbackMonth++;
    if (fallbackMonth > 11) {
      fallbackMonth = 0;
      fallbackYear++;
    }
    if (
      isValidMonthForInterval(fallbackMonth, effectiveOriginalMonth, interval)
    ) {
      break;
    }
  }

  const daysInFallbackMonth = getDaysInMonth(fallbackYear, fallbackMonth);
  const firstTargetDate =
    targetDates[0] === 32 ? daysInFallbackMonth : targetDates[0];
  return DateUtils.toDateAtNoon(
    `${fallbackYear}-${String(fallbackMonth + 1).padStart(2, '0')}-${String(
      Math.min(firstTargetDate, daysInFallbackMonth),
    ).padStart(2, '0')}`,
  );
}

// =============================================================================
// Schedule Sanitization & Correction
// =============================================================================

/**
 * Type guard to check if a schedule is recurring (has weekly/monthly config)
 */
function isRecurringSchedule(
  schedule: ValidatedBackupSchedule,
): schedule is BaseRecurringSchedule {
  return schedule.rep === true;
}

/**
 * Sanitize monthly schedule dates to prevent duplicate payments.
 * Handles cases where AI incorrectly interprets payment date variations
 * as multiple payments per month instead of a single payment with varying dates.
 * One-time schedules are returned unchanged.
 */
export function sanitizeMonthlyScheduleDates(
  schedule: ValidatedBackupSchedule,
): ValidatedBackupSchedule {
  // Skip one-time schedules
  if (!isRecurringSchedule(schedule)) {
    return schedule;
  }

  if (schedule.weekly || !schedule.dts || schedule.dts.length <= 1) {
    return schedule;
  }

  const sortedDates = [...schedule.dts].sort((a, b) => a - b);

  const hasStartOfMonth = sortedDates.some((d) => d <= 3);
  const hasEndOfMonth = sortedDates.some((d) => d >= 28 || d === 32);

  if (hasStartOfMonth && hasEndOfMonth) {
    console.warn(
      `Monthly schedule has dates at both start and end of month [${sortedDates.join(
        ', ',
      )}]. Using earliest date.`,
    );
    return { ...schedule, dts: [sortedDates[0]] };
  }

  const clusteredDates: number[][] = [];
  let currentCluster: number[] = [sortedDates[0]];

  for (let i = 1; i < sortedDates.length; i++) {
    const gap = sortedDates[i] - sortedDates[i - 1];
    if (gap <= 5) {
      currentCluster.push(sortedDates[i]);
    } else {
      if (currentCluster.length > 1) {
        clusteredDates.push(currentCluster);
      }
      currentCluster = [sortedDates[i]];
    }
  }

  if (currentCluster.length > 1) {
    clusteredDates.push(currentCluster);
  }

  if (clusteredDates.length > 0) {
    const consolidatedDates: number[] = [];
    let lastProcessedIndex = -1;

    for (const cluster of clusteredDates) {
      console.warn(
        `Monthly schedule has clustered dates [${cluster.join(
          ', ',
        )}]. Using earliest date: ${cluster[0]}.`,
      );
      consolidatedDates.push(cluster[0]);
      lastProcessedIndex = sortedDates.indexOf(cluster[cluster.length - 1]);
    }

    for (let i = lastProcessedIndex + 1; i < sortedDates.length; i++) {
      if (!clusteredDates.some((cluster) => cluster.includes(sortedDates[i]))) {
        consolidatedDates.push(sortedDates[i]);
      }
    }

    for (const date of sortedDates) {
      const isInCluster = clusteredDates.some((cluster) =>
        cluster.includes(date),
      );
      const isAlreadyAdded = consolidatedDates.includes(date);
      if (!isInCluster && !isAlreadyAdded) {
        consolidatedDates.push(date);
      }
    }

    const uniqueDates = [...new Set(consolidatedDates)].sort((a, b) => a - b);
    return { ...schedule, dts: uniqueDates };
  }

  return schedule;
}

/**
 * Correct schedule start dates to align with weekly/monthly patterns.
 * Ensures recurring schedules start on one of their selected days/dates.
 * One-time schedules are returned unchanged.
 *
 * @param schedule - The schedule to correct (with beg set to the desired start date)
 * @param itemName - Optional item name for logging
 * @param originalBegDate - The original schedule's start date (needed for quarterly/annual to determine valid months)
 */
export function correctScheduleStartDate(
  schedule: ValidatedBackupSchedule,
  itemName?: string,
  originalBegDate?: string,
): ValidatedBackupSchedule {
  // One-time schedules don't need correction - they have a fixed date
  if (!isRecurringSchedule(schedule)) {
    return schedule;
  }

  const sanitizedSchedule = sanitizeMonthlyScheduleDates(schedule);
  // After sanitization, we know it's still a recurring schedule
  if (!isRecurringSchedule(sanitizedSchedule)) {
    return sanitizedSchedule;
  }

  const logPrefix = itemName ? `[${itemName}]` : '';

  if (!sanitizedSchedule.beg) {
    return sanitizedSchedule;
  }

  const startDate = parseLocalDate(sanitizedSchedule.beg);
  let correctedDate: Date;

  // Use the `weekly` discriminant to properly narrow the type
  if (sanitizedSchedule.weekly === true) {
    // Weekly schedule
    const dys = sanitizedSchedule.dys;
    if (!dys || dys.length === 0) {
      return sanitizedSchedule;
    }

    // Get the interval (evy) - defaults to 1 for standard weekly
    const intervalWeeks = sanitizedSchedule.evy ?? 1;

    // For multi-week intervals, we need the original start date to find valid weeks
    let originalStartDate: Date | undefined;
    if (intervalWeeks > 1 && originalBegDate) {
      originalStartDate = parseLocalDate(originalBegDate);
    }

    correctedDate = findNextWeeklyOccurrenceWithInterval(
      startDate,
      dys,
      intervalWeeks,
      originalStartDate,
    );

    if (correctedDate.getTime() !== startDate.getTime()) {
      const originalDay = convertJsDayToSchemaDay(startDate.getDay());
      const correctedDay = convertJsDayToSchemaDay(correctedDate.getDay());
      const intervalName = intervalWeeks > 1 ? `Every ${intervalWeeks} weeks` : 'Weekly';
      console.log(
        `${logPrefix} ${intervalName} schedule corrected: ${
          sanitizedSchedule.beg
        } (day ${originalDay}) -> ${
          correctedDate.toISOString().split('T')[0]
        } (day ${correctedDay}), target days: [${dys.join(', ')}], interval: ${intervalWeeks} weeks`,
      );
    }
  } else if (sanitizedSchedule.weekly === false) {
    // Monthly schedule
    const dts = sanitizedSchedule.dts;
    if (!dts || dts.length === 0) {
      return sanitizedSchedule;
    }

    // Get the interval (evy) - defaults to 1 for standard monthly
    const interval = sanitizedSchedule.evy ?? 1;

    // For quarterly/annual schedules, we need the original month to find valid months
    let originalMonth: number | undefined;
    if (interval > 1 && originalBegDate) {
      originalMonth = parseLocalDate(originalBegDate).getMonth();
    }

    correctedDate = findNextMonthlyOccurrence(
      startDate,
      dts,
      interval,
      originalMonth,
    );

    if (correctedDate.getTime() !== startDate.getTime()) {
      const intervalName =
        interval === 12 ? 'Annual' : interval === 3 ? 'Quarterly' : 'Monthly';
      console.log(
        `${logPrefix} ${intervalName} schedule corrected: ${
          sanitizedSchedule.beg
        } (date ${startDate.getDate()}) -> ${
          correctedDate.toISOString().split('T')[0]
        } (date ${correctedDate.getDate()}), target dates: [${dts.join(', ')}], interval: ${interval}`,
      );
    }
  } else {
    // Unknown schedule type
    return sanitizedSchedule;
  }

  return {
    ...sanitizedSchedule,
    beg: correctedDate.toISOString().split('T')[0],
  };
}

/**
 * Correct all schedules in backup data.
 * Processes all items and corrects their schedule start dates to align with patterns.
 */
export function correctBackupDataDates(
  data: ValidatedBackupData,
): ValidatedBackupData {
  return {
    ...data,
    items: data.items.map((item) => ({
      ...item,
      sch: item.sch.map((schedule) => correctScheduleStartDate(schedule)),
    })),
  };
}
