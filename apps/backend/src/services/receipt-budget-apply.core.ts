/**
 * Pure logic for the sync APPLY's backdating and History backfill
 * (receipt-based budgeting v2, slice S5; decisions E5/E7). DB-free and
 * fixture-testable: the service does the RLS reads/writes and hands the rows
 * here.
 *
 * Three responsibilities:
 *
 * 1. BACKDATE PLAN (`planScheduleBackdate`, E5): where a created schedule
 *    starts. Periods tile a cadence grid anchored at the flow's NEWEST
 *    evidence date (never the clock, E9's principle); the schedule is
 *    backdated to the OLDEST of the up-to-RECEIPT_SYNC_BACKDATE_EVENTS
 *    periods before the current one that still holds evidence. Evidence
 *    older than the cap is neither backdated nor attached - the flow is
 *    still created going forward.
 *
 * 2. SCHEDULE INPUT (`scheduleInputForCadence`): the proposed cadence as the
 *    canonical schedule shape (weekly = weekly-on-the-grid-weekday; monthly /
 *    quarterly / yearly = every 1/3/12 months on the 1st), starting at the
 *    backdate plan's date. Month-grid periods always start on the 1st, so
 *    day-of-month clamping can never shift an occurrence.
 *
 * 3. BACKFILL TARGETS (`selectBackfillTargets`, E7): which evidence receipt
 *    lands in which calculated event, by period window; fully past periods
 *    (period end before today) are the ones the apply resolves into History.
 *    Evidence covered by no event (older than the backdated start) is
 *    reported as dropped. `dominantAttachTargets` picks the ONE event each
 *    receipt is linked to (a receipt row has a single schedule/position
 *    link): the event that received its largest allocated share.
 *
 * Money is integer cents end to end. Dates are 'YYYY-MM-DD' strings compared
 * lexicographically (chronological for this format), via the shared
 * `date-only` helpers - never local-timezone Date math.
 */

import { RECEIPT_SYNC_BACKDATE_EVENTS } from '@my-eb-app/shared/schemas/budget-tracker';
import type { BuildCadence } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ScheduleBase } from '@my-eb-app/shared/schemas/budget-tracker';
import { stepBackPeriods } from './receipt-budget-sync.core';
import type { FlowEvidenceEntry } from './receipt-budget-sync.core';
import { RECEIPT_FEES_LABEL } from './receipt/allocate-receipt-totals.core';
import type { StoredComposition } from '../repositories/receipt-transaction-lines.repository';
import { minusDays, daysBetween } from '../utils/date-only';

// --- cadence grid (E5) ------------------------------------------------------

const MONTH_STEP: Record<Exclude<BuildCadence, 'weekly'>, number> = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

const monthIndex = (iso: string): number => {
  const [y, m] = iso.split('-').map(Number);
  return y * 12 + (m - 1);
};

const monthStartIso = (index: number): string => {
  const year = Math.floor(index / 12);
  const month = index - year * 12 + 1;
  return `${year}-${String(month).padStart(2, '0')}-01`;
};

/**
 * The start of the cadence period containing `todayIso`, on the grid the
 * anchor date phases. Month cadences tile s-month windows starting on the
 * 1st of the anchor's month (so a yearly bill observed each March is due
 * March 1st, not January 1st); weekly tiles 7-day windows starting on the
 * anchor's weekday. An anchor in the future is clamped to today.
 */
export function currentPeriodStart(
  cadence: BuildCadence,
  anchorIso: string,
  todayIso: string,
): string {
  const anchor = anchorIso > todayIso ? todayIso : anchorIso;
  if (cadence === 'weekly') {
    const offset = ((daysBetween(anchor, todayIso) % 7) + 7) % 7;
    return minusDays(todayIso, offset);
  }
  const step = MONTH_STEP[cadence];
  const anchorIndex = monthIndex(anchor);
  const todayIndex = monthIndex(todayIso);
  const back = Math.floor((todayIndex - anchorIndex) / step) * step;
  return monthStartIso(anchorIndex + back);
}

export interface BackdatePlan {
  /** Schedule start: the oldest supported backdated period's start (the
   * current period's start when nothing backdates). */
  begIso: string;
  /** How many past periods the schedule reaches back (0..cap, E5). */
  backdatedPeriods: number;
  /** Past periods within the plan that HOLD evidence: exactly the periods
   * the E7 backfill posts and resolves into History (gap periods in between
   * backdate but stay unresolved). Powers the review's history preview
   * (S7), so the preview and the apply can never disagree. */
  pastPeriodsWithEvidence: number;
  /** The current (open) period's start. */
  currentPeriodStartIso: string;
}

/**
 * The E5 backdate decision for one flow: how far back its schedule starts.
 * Periods count back from the current one; the schedule is backdated to the
 * OLDEST period within the cap that holds evidence (gap periods in between
 * stay - E7 leaves them unresolved). No evidence inside the cap = no
 * backdate.
 */
export function planScheduleBackdate(
  cadence: BuildCadence,
  evidenceDates: readonly string[],
  todayIso: string,
): BackdatePlan {
  // Anchor = the newest evidence date not in the future, else today.
  let newest: string | null = null;
  for (const date of evidenceDates) {
    if (date <= todayIso && (newest === null || date > newest)) newest = date;
  }
  const anchor = newest ?? todayIso;

  const currentStart = currentPeriodStart(cadence, anchor, todayIso);
  let backdated = 0;
  let pastPeriodsWithEvidence = 0;
  for (let k = 1; k <= RECEIPT_SYNC_BACKDATE_EVENTS; k++) {
    const start = stepBackPeriods(currentStart, cadence, k);
    const end = minusDays(stepBackPeriods(currentStart, cadence, k - 1), 1);
    const supported = evidenceDates.some(
      (date) => date >= start && date <= end,
    );
    if (supported) {
      backdated = k;
      pastPeriodsWithEvidence += 1;
    }
  }
  return {
    begIso: stepBackPeriods(currentStart, cadence, backdated),
    backdatedPeriods: backdated,
    pastPeriodsWithEvidence,
    currentPeriodStartIso: currentStart,
  };
}

// --- schedule input ---------------------------------------------------------

/** 'YYYY-MM-DD' -> Date at noon UTC (the backend's stored-date convention). */
export function isoToNoonUtc(iso: string): Date {
  return new Date(`${iso}T12:00:00Z`);
}

/** JS getUTCDay() (0=Sunday) -> schedule weekday (1=Sunday). */
const scheduleWeekday = (iso: string): number =>
  isoToNoonUtc(iso).getUTCDay() + 1;

/**
 * The proposed cadence as a canonical schedule (repeating; weekly on the
 * start date's weekday, month cadences every 1/3/12 months on the 1st),
 * starting at `begIso` with the confirmed per-occurrence amount.
 */
export function scheduleInputForCadence(
  cadence: BuildCadence,
  begIso: string,
  amountCents: number,
): ScheduleBase {
  if (cadence === 'weekly') {
    return {
      amt: amountCents,
      rep: true,
      weekly: true,
      evy: 1,
      dys: [scheduleWeekday(begIso)],
      beg: isoToNoonUtc(begIso),
    };
  }
  return {
    amt: amountCents,
    rep: true,
    weekly: false,
    evy: MONTH_STEP[cadence],
    dts: [1],
    beg: isoToNoonUtc(begIso),
  };
}

// --- backfill targets (E7) --------------------------------------------------

/** A calculated event as the backfill needs it (subset of FlowEvent). */
export interface BackfillEventLite {
  flowId: string;
  schId: string;
  pos: number;
  /** The event's due date, 'YYYY-MM-DD'. */
  dueDateIso: string;
  periodStart: string;
  periodEnd: string;
}

/** One event with the evidence receipts that fall inside its period. */
export interface BackfillMatch {
  event: BackfillEventLite;
  entries: FlowEvidenceEntry[];
  /** True when the period is fully past (ends before today): E7 resolves it
   * into History. The current period stays open. */
  isPast: boolean;
}

export interface BackfillTargets {
  matches: BackfillMatch[];
  /** Evidence covered by no event: older than the backdated start (E5's
   * no-backdate-no-attach) or outside every period window. */
  dropped: FlowEvidenceEntry[];
}

/**
 * Assign one flow's evidence entries to its calculated events by period
 * window ([periodStart, periodEnd] containment, lexicographic dates).
 */
export function selectBackfillTargets(
  events: readonly BackfillEventLite[],
  entries: readonly FlowEvidenceEntry[],
  todayIso: string,
): BackfillTargets {
  const byEvent = new Map<string, BackfillMatch>();
  const dropped: FlowEvidenceEntry[] = [];
  for (const entry of entries) {
    const event = events.find(
      (e) => e.periodStart <= entry.date && entry.date <= e.periodEnd,
    );
    if (!event) {
      dropped.push(entry);
      continue;
    }
    const key = `${event.schId}|${event.pos}`;
    let match = byEvent.get(key);
    if (!match) {
      match = { event, entries: [], isPast: event.periodEnd < todayIso };
      byEvent.set(key, match);
    }
    match.entries.push(entry);
  }
  return { matches: [...byEvent.values()], dropped };
}

// --- attach targets ---------------------------------------------------------

export interface AttachTarget {
  receiptId: string;
  schId: string;
  pos: number;
}

/**
 * One attach target per receipt: the event that received the receipt's
 * LARGEST allocated share (a receipt row links to a single event). Ties
 * break deterministically: earlier due date, then schedule id, then
 * position.
 */
export function dominantAttachTargets(
  matches: readonly BackfillMatch[],
): AttachTarget[] {
  interface Candidate {
    cents: number;
    dueDateIso: string;
    schId: string;
    pos: number;
  }
  const best = new Map<string, Candidate>();
  for (const match of matches) {
    for (const entry of match.entries) {
      const candidate: Candidate = {
        cents: entry.cents,
        dueDateIso: match.event.dueDateIso,
        schId: match.event.schId,
        pos: match.event.pos,
      };
      const current = best.get(entry.rcptId);
      if (!current || wins(candidate, current)) {
        best.set(entry.rcptId, candidate);
      }
    }
  }
  return [...best.entries()].map(([receiptId, c]) => ({
    receiptId,
    schId: c.schId,
    pos: c.pos,
  }));
}

function wins(
  a: { cents: number; dueDateIso: string; schId: string; pos: number },
  b: { cents: number; dueDateIso: string; schId: string; pos: number },
): boolean {
  if (a.cents !== b.cents) return a.cents > b.cents;
  if (a.dueDateIso !== b.dueDateIso) return a.dueDateIso < b.dueDateIso;
  if (a.schId !== b.schId) return a.schId < b.schId;
  return a.pos < b.pos;
}

// --- composition snapshots --------------------------------------------------

/**
 * The provenance snapshot for one posted (receipt, flow) transaction: the
 * routed lines at their raw prices plus one synthetic fee line reconciling
 * to the allocated share (the same shape the association engine persists).
 * Lines without an id cannot be referenced durably and fold into the fee.
 */
export function compositionForEntry(
  entry: FlowEvidenceEntry,
): StoredComposition {
  const lines = entry.lines
    .filter((line) => line.lineId !== undefined)
    .map((line) => ({
      lineId: line.lineId as string,
      ...(line.nm !== undefined && { nm: line.nm }),
      ...(line.prod !== undefined && { prod: line.prod }),
      amt: line.cents,
    }));
  const prodSub = lines.reduce((sum, line) => sum + line.amt, 0);
  return {
    lines,
    fee: { label: RECEIPT_FEES_LABEL, amt: entry.cents - prodSub },
    prodSub,
  };
}
