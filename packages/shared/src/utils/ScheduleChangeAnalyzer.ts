import type {
  Schedule,
  ScheduleBase,
} from '../schemas/budget-tracker/schedule.schema';
import type { ItemEventChange } from '../schemas/budget-tracker/change.schema';

/**
 * Result of analyzing whether a schedule change requires clearing customizations.
 */
export interface ScheduleChangeAnalysis {
  /** Whether any customizations need to be cleared */
  requiresClearing: boolean;
  /** The customizations that will be affected */
  affectedChanges: ItemEventChange[];
  /** Total number of transactions across affected changes */
  transactionCount: number;
  /** Total value of transactions in cents (absolute values summed) */
  transactionTotal: number;
  /** Human-readable reason for the decision */
  reason: string;
}

/**
 * Compares two arrays for equality (order-sensitive).
 */
function arraysEqual(a?: number[], b?: number[]): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  return a.every((v, i) => v === b[i]);
}

/**
 * Compares two dates for equality.
 * Handles Date objects, strings, and undefined.
 * Uses UTC methods to avoid timezone issues when comparing database dates
 * (stored at midnight UTC) with API dates (which may have different times).
 */
function datesEqual(a?: Date | string, b?: Date | string): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const dateA = a instanceof Date ? a : new Date(a);
  const dateB = b instanceof Date ? b : new Date(b);
  // Compare just the date portion in UTC (not time) to avoid timezone issues
  return (
    dateA.getUTCFullYear() === dateB.getUTCFullYear() &&
    dateA.getUTCMonth() === dateB.getUTCMonth() &&
    dateA.getUTCDate() === dateB.getUTCDate()
  );
}

/**
 * Counts total transactions across all changes.
 */
function countTransactions(changes: ItemEventChange[]): number {
  return changes.reduce((sum, c) => sum + (c.txs?.length || 0), 0);
}

/**
 * Sums the absolute value of all transactions across all changes.
 * Returns total in cents.
 */
function sumTransactions(changes: ItemEventChange[]): number {
  return changes.reduce((sum, c) => {
    if (!c.txs) return sum;
    return sum + c.txs.reduce((txSum, tx) => txSum + Math.abs(tx.amount), 0);
  }, 0);
}

/**
 * Checks if only the amount changed between two schedules.
 * All timing properties must be identical.
 */
function isAmountOnlyChange(
  oldSchedule: Schedule | ScheduleBase,
  newSchedule: Schedule | ScheduleBase,
): boolean {
  return (
    oldSchedule.rep === newSchedule.rep &&
    oldSchedule.weekly === newSchedule.weekly &&
    oldSchedule.evy === newSchedule.evy &&
    arraysEqual(oldSchedule.dts, newSchedule.dts) &&
    arraysEqual(oldSchedule.dys, newSchedule.dys) &&
    datesEqual(oldSchedule.beg, newSchedule.beg) &&
    datesEqual(oldSchedule.end, newSchedule.end) &&
    datesEqual(oldSchedule.on, newSchedule.on)
  );
}

/**
 * Checks if only the end date changed, and it was extended (moved later or removed).
 * This is safe because it only adds positions at the end without affecting existing ones.
 */
function isEndDateExtension(
  oldSchedule: Schedule | ScheduleBase,
  newSchedule: Schedule | ScheduleBase,
): boolean {
  // Check if ONLY end date changed
  const onlyEndChanged =
    oldSchedule.rep === newSchedule.rep &&
    oldSchedule.weekly === newSchedule.weekly &&
    oldSchedule.evy === newSchedule.evy &&
    arraysEqual(oldSchedule.dts, newSchedule.dts) &&
    arraysEqual(oldSchedule.dys, newSchedule.dys) &&
    datesEqual(oldSchedule.beg, newSchedule.beg) &&
    datesEqual(oldSchedule.on, newSchedule.on) &&
    !datesEqual(oldSchedule.end, newSchedule.end);

  if (onlyEndChanged) {
    // End removed = extension (infinite end)
    if (!newSchedule.end) return true;

    // End moved later = extension
    if (oldSchedule.end && newSchedule.end) {
      const oldEnd =
        oldSchedule.end instanceof Date
          ? oldSchedule.end
          : new Date(oldSchedule.end);
      const newEnd =
        newSchedule.end instanceof Date
          ? newSchedule.end
          : new Date(newSchedule.end);
      return newEnd > oldEnd;
    }
  }
  return false;
}

/**
 * Analyzes whether a schedule change requires clearing customizations.
 *
 * Conservative approach: if any timing property changes (except amount-only
 * or end date extension), all customizations for that schedule are cleared.
 *
 * @param oldSchedule - The schedule before modification
 * @param newSchedule - The schedule after modification
 * @param existingChanges - All ItemEventChanges for the item (will filter by schedule)
 * @returns Analysis result indicating whether clearing is required
 */
export function analyzeScheduleChange(
  oldSchedule: Schedule,
  newSchedule: Schedule | ScheduleBase,
  existingChanges: ItemEventChange[],
): ScheduleChangeAnalysis {
  // Filter to only changes for this specific schedule
  const scheduleChanges = existingChanges.filter(
    (c) => c.schId === oldSchedule.id,
  );

  // No customizations = no warning needed
  if (scheduleChanges.length === 0) {
    return {
      requiresClearing: false,
      affectedChanges: [],
      transactionCount: 0,
      transactionTotal: 0,
      reason: 'No customizations exist',
    };
  }

  // Amount-only change = no clearing needed
  if (isAmountOnlyChange(oldSchedule, newSchedule)) {
    return {
      requiresClearing: false,
      affectedChanges: [],
      transactionCount: 0,
      transactionTotal: 0,
      reason: 'Amount change only - customizations preserved',
    };
  }

  // End date moved later = no clearing needed
  if (isEndDateExtension(oldSchedule, newSchedule)) {
    return {
      requiresClearing: false,
      affectedChanges: [],
      transactionCount: 0,
      transactionTotal: 0,
      reason: 'End date extended - customizations preserved',
    };
  }

  // All other timing changes = clear all customizations
  return {
    requiresClearing: true,
    affectedChanges: scheduleChanges,
    transactionCount: countTransactions(scheduleChanges),
    transactionTotal: sumTransactions(scheduleChanges),
    reason: 'Schedule timing changed - customizations will be cleared',
  };
}

/**
 * Checks if a schedule can be deleted without warning.
 * Returns true if no active customizations exist for the schedule.
 *
 * @param scheduleId - The ID of the schedule to check
 * @param changes - All ItemEventChanges for the item
 * @returns true if safe to delete without warning
 */
export function canDeleteScheduleWithoutWarning(
  scheduleId: string,
  changes: ItemEventChange[],
): boolean {
  const scheduleChanges = changes.filter((c) => c.schId === scheduleId);
  return scheduleChanges.length === 0;
}

/**
 * Gets all customizations for a specific schedule.
 *
 * @param scheduleId - The ID of the schedule
 * @param changes - All ItemEventChanges
 * @returns Array of changes for the specified schedule
 */
export function getChangesForSchedule(
  scheduleId: string,
  changes: ItemEventChange[],
): ItemEventChange[] {
  return changes.filter((c) => c.schId === scheduleId);
}

/**
 * Checks if a schedule change is significant enough to require user confirmation.
 * This is used by useItemForm to determine when to show the warning dialog.
 *
 * A change is considered significant if any timing property changes,
 * EXCEPT for:
 * - Amount-only changes
 * - End date extension (moved later or removed)
 *
 * @param oldSchedule - The schedule before modification
 * @param newSchedule - The schedule after modification
 * @returns true if the change requires user confirmation
 */
export function hasSignificantScheduleChange(
  oldSchedule: ScheduleBase,
  newSchedule: ScheduleBase,
): boolean {
  // rep/weekly toggle = significant
  if (oldSchedule.rep !== newSchedule.rep) return true;
  if (oldSchedule.weekly !== newSchedule.weekly) return true;

  // Frequency change = significant
  if (oldSchedule.evy !== newSchedule.evy) return true;

  // Days of week change = significant
  if (!arraysEqual(oldSchedule.dys, newSchedule.dys)) return true;

  // Days of month change = significant
  if (!arraysEqual(oldSchedule.dts, newSchedule.dts)) return true;

  // One-time date change = significant
  if (oldSchedule.rep === false) {
    if (!datesEqual(oldSchedule.on, newSchedule.on)) return true;
  }

  // Start date change (any direction) = significant
  if (!datesEqual(oldSchedule.beg, newSchedule.beg)) return true;

  // End date change - only significant if moved earlier or added
  if (!datesEqual(oldSchedule.end, newSchedule.end)) {
    // End date removed = safe (extension)
    if (!newSchedule.end) return false;

    // End date added where there was none = significant (might cut off events)
    if (!oldSchedule.end && newSchedule.end) return true;

    // End date moved - check direction
    if (oldSchedule.end && newSchedule.end) {
      const oldEnd =
        oldSchedule.end instanceof Date
          ? oldSchedule.end
          : new Date(oldSchedule.end);
      const newEnd =
        newSchedule.end instanceof Date
          ? newSchedule.end
          : new Date(newSchedule.end);
      // Only significant if moved earlier
      if (newEnd < oldEnd) return true;
    }
  }

  // Amount-only change = not significant (handled gracefully)
  return false;
}
