import type { FlowEventChange } from '../schemas/budget-tracker/change.schema';
import { DateUtils } from './DateUtils';
import {
  lastPositionOnOrBefore,
  type ScheduleTiming,
} from './scheduleOccurrences';

/**
 * How an edit to one schedule's timing affects the records attached to its
 * positions (customizations, transactions, resolved/deleted markers, receipts).
 *
 * - `unchanged`: positions do not move (amount only, end date pushed later or
 *   removed). Nothing is cleared.
 * - `truncate`: a recurring schedule whose only timing edit is an end date
 *   added or moved earlier. Positions up to and including `lastKeptPosition`
 *   are untouched; only later positions lose their records.
 * - `reset`: anything else. Positions may have shifted, so every record on the
 *   schedule is cleared.
 *
 * The client (warning copy, res/del it sends) and the server (rows it deletes)
 * both call this, so they cannot disagree.
 */
export type ScheduleTimingChange =
  | { kind: 'unchanged' }
  | { kind: 'truncate'; lastKeptPosition: number; cutoff: Date }
  | { kind: 'reset' };

/**
 * Cost of a schedule edit or deletion, as shown to the user.
 */
export interface ScheduleChangeAnalysis {
  /** Whether any customizations need to be cleared */
  requiresClearing: boolean;
  /** The customizations that will be affected */
  affectedChanges: FlowEventChange[];
  /** Total number of transactions across affected changes */
  transactionCount: number;
  /** Total value of transactions in cents (absolute values summed) */
  transactionTotal: number;
  /** Human-readable reason for the decision */
  reason: string;
}

/** {@link ScheduleChangeAnalysis} plus the position-scoped res/del split. */
export interface ScheduleEditImpact extends ScheduleChangeAnalysis {
  timing: ScheduleTimingChange;
  /** Resolved positions the edit clears */
  affectedRes: number[];
  /** Deleted positions the edit clears */
  affectedDel: number[];
  /** Resolved positions that survive the edit */
  keptRes: number[];
  /** Deleted positions that survive the edit */
  keptDel: number[];
}

/** The records currently attached to the schedule being edited. */
export interface ScheduleRecords {
  changes: FlowEventChange[];
  res?: number[];
  del?: number[];
}

/** Calendar day of a date (UTC components, matching noon-normalized dates). */
function dayKey(value?: Date | string): number | undefined {
  if (!value) return undefined;
  const d = value instanceof Date ? value : new Date(value);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

function sameList(a?: number[], b?: number[]): boolean {
  const x = [...(a ?? [])].sort((m, n) => m - n);
  const y = [...(b ?? [])].sort((m, n) => m - n);
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

/** Every timing field except the end date is equal. */
function sameCadence(a: ScheduleTiming, b: ScheduleTiming): boolean {
  const repeating = a.rep ?? false;
  if (repeating !== (b.rep ?? false)) return false;
  if (!repeating) return dayKey(a.on) === dayKey(b.on);

  const weekly = a.weekly ?? false;
  return (
    weekly === (b.weekly ?? false) &&
    (a.evy ?? 1) === (b.evy ?? 1) &&
    dayKey(a.beg) === dayKey(b.beg) &&
    (weekly ? sameList(a.dys, b.dys) : sameList(a.dts, b.dts))
  );
}

/**
 * Classifies a timing edit. A change to `startPos` alone is not a timing
 * change (it only renumbers), but it disqualifies `truncate`, because the
 * cutoff position would be counted on a different numbering.
 */
export function classifyScheduleTimingChange(
  oldSchedule: ScheduleTiming,
  newSchedule: ScheduleTiming,
): ScheduleTimingChange {
  if (!sameCadence(oldSchedule, newSchedule)) return { kind: 'reset' };

  const oldEnd = dayKey(oldSchedule.end);
  const newEnd = dayKey(newSchedule.end);
  if (oldEnd === newEnd) return { kind: 'unchanged' };
  // Removing the end, or pushing it later, only adds positions at the end.
  if (newEnd === undefined || (oldEnd !== undefined && newEnd > oldEnd)) {
    return { kind: 'unchanged' };
  }

  // The end was added or moved earlier.
  const sameStartPos =
    (oldSchedule.startPos || 1) === (newSchedule.startPos || 1);
  if (!(oldSchedule.rep ?? false) || !sameStartPos || !newSchedule.end) {
    return { kind: 'reset' };
  }
  const cutoff = DateUtils.toDateAtNoon(newSchedule.end);
  return {
    kind: 'truncate',
    lastKeptPosition: lastPositionOnOrBefore(oldSchedule, cutoff),
    cutoff,
  };
}

/** Whether the record at `position` is cleared by `change`. */
export function isPositionAffected(
  change: ScheduleTimingChange,
  position: number,
): boolean {
  if (change.kind === 'unchanged') return false;
  if (change.kind === 'reset') return true;
  return position > change.lastKeptPosition;
}

/**
 * What a schedule edit clears, scoped to the positions it actually affects.
 *
 * @param oldSchedule - The schedule as saved (with `id` to filter `changes`)
 * @param newSchedule - The schedule as edited
 * @param records - The schedule's customizations and resolved/deleted positions
 */
export function analyzeScheduleChange(
  oldSchedule: ScheduleTiming & { id?: string },
  newSchedule: ScheduleTiming,
  records: ScheduleRecords,
): ScheduleEditImpact {
  const timing = classifyScheduleTimingChange(oldSchedule, newSchedule);
  const affects = (pos: number) => isPositionAffected(timing, pos);

  const scheduleChanges = oldSchedule.id
    ? records.changes.filter((c) => c.schId === oldSchedule.id)
    : records.changes;
  const affectedChanges = scheduleChanges.filter((c) => affects(c.pos));
  const res = records.res ?? [];
  const del = records.del ?? [];
  const affectedRes = res.filter(affects);
  const affectedDel = del.filter(affects);
  const transactions = affectedChanges.flatMap((c) => c.txs ?? []);
  const requiresClearing =
    affectedChanges.length + affectedRes.length + affectedDel.length > 0;

  return {
    timing,
    requiresClearing,
    affectedChanges,
    affectedRes,
    affectedDel,
    keptRes: res.filter((p) => !affects(p)),
    keptDel: del.filter((p) => !affects(p)),
    transactionCount: transactions.length,
    transactionTotal: transactions.reduce(
      (sum, tx) => sum + Math.abs(tx.amount),
      0,
    ),
    reason: reasonFor(timing, requiresClearing),
  };
}

/**
 * Checks if a schedule can be deleted without warning.
 * Returns true if no active customizations exist for the schedule.
 *
 * @param scheduleId - The ID of the schedule to check
 * @param changes - All FlowEventChanges for the flow
 * @returns true if safe to delete without warning
 */
export function canDeleteScheduleWithoutWarning(
  scheduleId: string,
  changes: FlowEventChange[],
): boolean {
  const scheduleChanges = changes.filter((c) => c.schId === scheduleId);
  return scheduleChanges.length === 0;
}

/**
 * Gets all customizations for a specific schedule.
 *
 * @param scheduleId - The ID of the schedule
 * @param changes - All FlowEventChanges
 * @returns Array of changes for the specified schedule
 */
export function getChangesForSchedule(
  scheduleId: string,
  changes: FlowEventChange[],
): FlowEventChange[] {
  return changes.filter((c) => c.schId === scheduleId);
}

function reasonFor(
  timing: ScheduleTimingChange,
  requiresClearing: boolean,
): string {
  if (!requiresClearing) {
    return timing.kind === 'unchanged'
      ? 'Timing unchanged - customizations preserved'
      : 'No customizations affected';
  }
  return timing.kind === 'truncate'
    ? 'End date excludes later events - their customizations will be cleared'
    : 'Schedule timing changed - customizations will be cleared';
}
