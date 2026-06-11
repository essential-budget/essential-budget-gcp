/**
 * Date normalization functions for API/SSE entity data.
 *
 * Converts ISO string dates to Date objects at noon to ensure
 * consistent date handling across the application.
 *
 * Pure functions — no class dependencies, no state.
 *
 * Identity-preserving (C-M1): every function returns the ORIGINAL object
 * when no field needed conversion (already-normalized Date instances).
 * EntityStateStore re-runs these over whole collections on every write, so
 * fresh objects for untouched rows broke referential equality and defeated
 * React.memo across entire lists on every SSE event.
 */

import type {
  Item,
  ItemEventChange,
  HistoryItem,
  Schedule,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

/** Convert unless the value is already a normalized Date instance. */
function toNoonIfNeeded(value: Date | string): Date {
  return value instanceof Date ? value : DateUtils.toDateAtNoon(value);
}

function needsConversion(value: Date | string | undefined | null): boolean {
  return value !== null && value !== undefined && !(value instanceof Date);
}

/**
 * Normalizes schedule dates from API (ISO strings) to Date objects at noon.
 * Returns the original schedule when all date fields are already Dates.
 */
export function normalizeScheduleDates(schedule: Schedule): Schedule {
  if (
    !needsConversion(schedule.on) &&
    !needsConversion(schedule.beg) &&
    !needsConversion(schedule.end)
  ) {
    return schedule;
  }

  const normalized = { ...schedule };
  if (schedule.on) {
    normalized.on = toNoonIfNeeded(schedule.on);
  }
  if (schedule.beg) {
    normalized.beg = toNoonIfNeeded(schedule.beg);
  }
  if (schedule.end) {
    normalized.end = toNoonIfNeeded(schedule.end);
  }
  return normalized;
}

/**
 * Normalizes all schedule dates in an item. Returns the original item when
 * every schedule is already normalized.
 */
export function normalizeItemDates(item: Item): Item {
  if (!item.sch || item.sch.length === 0) {
    return item;
  }

  let changed = false;
  const normalizedSchedules = item.sch.map((schedule) => {
    const normalized = normalizeScheduleDates(schedule);
    if (normalized !== schedule) {
      changed = true;
    }
    return normalized;
  });

  if (!changed) {
    return item;
  }
  return { ...item, sch: normalizedSchedules };
}

/**
 * Normalizes dates in an ItemEventChange from API (ISO strings) to Date
 * objects (payOn, pdOn, and transaction dates). Returns the original change
 * when nothing needed conversion.
 */
export function normalizeChangeDates(change: ItemEventChange): ItemEventChange {
  const txsNeedConversion =
    !!change.txs && change.txs.some((tx) => needsConversion(tx.date));

  if (
    !needsConversion(change.payOn) &&
    !needsConversion(change.pdOn) &&
    !txsNeedConversion
  ) {
    return change;
  }

  const normalized = { ...change };
  if (change.payOn) {
    normalized.payOn = toNoonIfNeeded(change.payOn);
  }
  if (change.pdOn) {
    normalized.pdOn = toNoonIfNeeded(change.pdOn);
  }
  if (txsNeedConversion && change.txs) {
    normalized.txs = change.txs.map((tx) =>
      needsConversion(tx.date) ? { ...tx, date: toNoonIfNeeded(tx.date) } : tx,
    );
  }
  return normalized;
}

/**
 * Normalizes dates in a HistoryItem from API (ISO strings) to Date objects.
 * Uses abbreviated field names from the Zod schema: due, pd, dt.
 * Returns the original item when nothing needed conversion.
 */
export function normalizeHistoryDates(history: HistoryItem): HistoryItem {
  if (
    !needsConversion(history.dt) &&
    !needsConversion(history.due) &&
    !needsConversion(history.pd)
  ) {
    return history;
  }

  const normalized = { ...history };
  // dt = event date
  if (history.dt) {
    normalized.dt = toNoonIfNeeded(history.dt);
  }
  // due = due date
  if (history.due) {
    normalized.due = toNoonIfNeeded(history.due);
  }
  // pd = paid date
  if (history.pd) {
    normalized.pd = toNoonIfNeeded(history.pd);
  }
  return normalized;
}
