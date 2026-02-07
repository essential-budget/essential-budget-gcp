/**
 * Date normalization functions for API/SSE entity data.
 *
 * Converts ISO string dates to Date objects at noon to ensure
 * consistent date handling across the application.
 *
 * Pure functions — no class dependencies, no state.
 */

import type {
  Item,
  ItemEventChange,
  HistoryItem,
  Schedule,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils } from '@my-eb-app/shared';

/**
 * Normalizes schedule dates from API (ISO strings) to Date objects at noon.
 * This ensures consistent date handling across the application.
 */
export function normalizeScheduleDates(schedule: Schedule): Schedule {
  const normalized = { ...schedule };

  if (schedule.on) {
    normalized.on = DateUtils.toDateAtNoon(schedule.on);
  }
  if (schedule.beg) {
    normalized.beg = DateUtils.toDateAtNoon(schedule.beg);
  }
  if (schedule.end) {
    normalized.end = DateUtils.toDateAtNoon(schedule.end);
  }

  return normalized;
}

/**
 * Normalizes all schedule dates in an item.
 */
export function normalizeItemDates(item: Item): Item {
  if (!item.sch || item.sch.length === 0) {
    return item;
  }

  return {
    ...item,
    sch: item.sch.map(normalizeScheduleDates),
  };
}

/**
 * Normalizes dates in an ItemEventChange from API (ISO strings) to Date objects.
 * This includes payOn, pdOn, and transaction dates.
 */
export function normalizeChangeDates(change: ItemEventChange): ItemEventChange {
  const normalized = { ...change };

  if (change.payOn) {
    normalized.payOn = DateUtils.toDateAtNoon(change.payOn);
  }
  if (change.pdOn) {
    normalized.pdOn = DateUtils.toDateAtNoon(change.pdOn);
  }
  if (change.txs && change.txs.length > 0) {
    normalized.txs = change.txs.map((tx) => ({
      ...tx,
      date: DateUtils.toDateAtNoon(tx.date),
    }));
  }

  return normalized;
}

/**
 * Normalizes dates in a HistoryItem from API (ISO strings) to Date objects.
 * Uses abbreviated field names from the Zod schema: due, pd, dt
 */
export function normalizeHistoryDates(history: HistoryItem): HistoryItem {
  const normalized = { ...history };

  // dt = event date
  if (history.dt) {
    normalized.dt = DateUtils.toDateAtNoon(history.dt);
  }
  // due = due date
  if (history.due) {
    normalized.due = DateUtils.toDateAtNoon(history.due);
  }
  // pd = paid date
  if (history.pd) {
    normalized.pd = DateUtils.toDateAtNoon(history.pd);
  }

  return normalized;
}
