/**
 * Receipt budget proposal engine (receipt-first workflow) - pure, DB-free,
 * fixture-testable. Deterministic by design: NO AI anywhere (D9).
 *
 * Turns a budget's eligible receipt facts (the same `ReportFacts` every
 * receipt report sees) plus the budget's existing structure into ONE payload
 * that drives every receipt-first surface:
 *
 * - 'collecting': the structure is empty and the D8 unlock is not met yet;
 *   the payload carries progress numbers for the journey card.
 * - 'ready': the structure is empty and receipts span >= 14 days, total
 *   >= 10, and >= 2 departments are proposable (>= 4 receipts each). The
 *   payload carries the initial build rows.
 * - 'built': the budget has structure. The payload carries an update diff:
 *   new categories and amount revisions only, never a rebuild (D10).
 *
 * Amounts (D9): receipts aggregate at the department level using the exact
 * spend allocation the Spending report uses (paid totals split by
 * non-discount line weights; lineless receipts land in 'other'). With < 2
 * full calendar months of history the amount is the observed daily rate
 * scaled to a month (an early estimate, disclosed as such); with >= 2 full
 * months it is the median of monthly totals over those full months,
 * INCLUDING zero months (a typical month, not a typical spending month).
 * Every amount rounds UP to the next whole dollar and carries its basis.
 */

import {
  departmentOf,
  departmentLabel,
  RECEIPT_DEPARTMENTS,
} from '@my-eb-app/shared';
import {
  RECEIPT_BUILD_MIN_SPAN_DAYS,
  RECEIPT_BUILD_MIN_RECEIPTS,
  RECEIPT_BUILD_MIN_DEPARTMENTS,
  RECEIPT_BUILD_DEPT_MIN_RECEIPTS,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  ReceiptBudgetProposal,
  ProposedCategory,
  ProposalAmountRevision,
  ProposalBasis,
  ProposalAmountMethod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { allocateExactly, type ReportFacts } from './receipt-reports.compute';
import { daysBetween } from '../utils/date-only';

// --- existing structure (inputs the service fetches, RLS-scoped) ------------

export interface ExistingCategoryLite {
  id: string;
  nm: string;
  typ: 'I' | 'E' | 'T';
}

export interface ExistingScheduleLite {
  id: string;
  /** Integer cents, PER OCCURRENCE (not per month). */
  amt: number;
  repeating: boolean;
  weekly: boolean;
  /**
   * `schedules.interval_every`: the cadence multiplier (3 = quarterly,
   * 12 = annually). NULL means every 1.
   */
  intervalEvery: number | null;
  /**
   * Count of the schedule's `schedule_monthly_dates` rows. 2+ (e.g. the 1st
   * and the 15th) means 2+ occurrences of `amt` per month.
   */
  monthlyDatesCount: number;
}

export interface ExistingFlowLite {
  id: string;
  nm: string;
  catId: string;
  schedules: ExistingScheduleLite[];
}

/** The budget's current structure, for state + the update diff. */
export interface ExistingStructure {
  categories: ExistingCategoryLite[];
  flows: ExistingFlowLite[];
}

// --- internals --------------------------------------------------------------

/** Average month length, matching the reports' 365-day annualization base. */
const DAYS_PER_MONTH = 365 / 12;

interface DeptStats {
  dept: string;
  receipts: number;
  totalCents: number;
  byMonth: Map<string, number>;
}

function monthOf(date: string): string {
  return date.slice(0, 7);
}

/** Median that mirrors the reports engine (mean of middles on even counts). */
function medianOf(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) / 2 : s[mid];
}

/** Round cents UP to the next whole dollar (D9). */
function ceilToDollar(cents: number): number {
  return Math.ceil(cents / 100) * 100;
}

/**
 * Department spend rollup using the Spending report's allocation: each
 * receipt's PAID total split across departments by non-discount line weights
 * (exact via largest remainder); a lineless receipt lands wholesale in
 * 'other'. A department's receipt count is the number of receipts that
 * allocated any cents to it.
 */
function departmentStats(facts: ReportFacts): Map<string, DeptStats> {
  const linesByReceipt = new Map<string, ReportFacts['lines']>();
  for (const line of facts.lines) {
    const arr = linesByReceipt.get(line.rcptId);
    if (arr) arr.push(line);
    else linesByReceipt.set(line.rcptId, [line]);
  }

  const stats = new Map<string, DeptStats>();
  for (const receipt of facts.receipts) {
    const month = monthOf(receipt.date);
    const lines = (linesByReceipt.get(receipt.id) ?? []).filter(
      (l) => !l.isDiscount && l.totalCents > 0,
    );
    const weights = new Map<string, number>();
    for (const line of lines) {
      const dept = departmentOf(line.prod);
      weights.set(dept, (weights.get(dept) ?? 0) + line.totalCents);
    }
    const allocation =
      weights.size > 0
        ? allocateExactly(receipt.totalCents, weights)
        : new Map([['other', receipt.totalCents]]);
    for (const [dept, cents] of allocation) {
      let s = stats.get(dept);
      if (!s) {
        s = { dept, receipts: 0, totalCents: 0, byMonth: new Map() };
        stats.set(dept, s);
      }
      s.receipts += 1;
      s.totalCents += cents;
      s.byMonth.set(month, (s.byMonth.get(month) ?? 0) + cents);
    }
  }
  return stats;
}

/** 'YYYY-MM' months whose ENTIRE calendar month lies within [first, last]. */
export function fullCalendarMonths(first: string, last: string): string[] {
  const months: string[] = [];
  const [fy, fm] = first.split('-').map(Number);
  const [ly, lm] = last.split('-').map(Number);
  for (let y = fy, m = fm; y < ly || (y === ly && m <= lm); ) {
    const month = `${y}-${String(m).padStart(2, '0')}`;
    const firstDay = `${month}-01`;
    // Day 0 of the NEXT month = the last day of this month (UTC).
    const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    if (first <= firstDay && last >= lastDay) months.push(month);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return months;
}

// --- the engine -------------------------------------------------------------

export function computeBudgetProposal(
  facts: ReportFacts,
  structure: ExistingStructure,
  cur: string,
): ReceiptBudgetProposal {
  const hasStructure =
    structure.categories.length > 0 || structure.flows.length > 0;

  if (facts.receipts.length === 0) {
    return {
      state: hasStructure ? 'built' : 'collecting',
      cur,
      progress: { receipts: 0, spanDays: 0, proposableDepartments: 0 },
      proposals: [],
      update: hasStructure ? { newCategories: [], amountRevisions: [] } : null,
    };
  }

  let first = facts.receipts[0].date;
  let last = facts.receipts[0].date;
  for (const r of facts.receipts) {
    if (r.date < first) first = r.date;
    if (r.date > last) last = r.date;
  }
  const spanDays = daysBetween(first, last) + 1; // inclusive

  const stats = departmentStats(facts);
  const fullMonths = fullCalendarMonths(first, last);
  const method: ProposalAmountMethod =
    fullMonths.length >= 2 ? 'median' : 'early';

  const proposable = [...stats.values()].filter(
    (s) => s.receipts >= RECEIPT_BUILD_DEPT_MIN_RECEIPTS,
  );

  const basisFor = (s: DeptStats): ProposalBasis => ({
    receipts: s.receipts,
    firstDate: first,
    lastDate: last,
    spanDays,
    method,
    months: method === 'median' ? fullMonths.length : 0,
  });

  const amountFor = (s: DeptStats): number => {
    if (method === 'median') {
      // Median of monthly totals over the FULL months, zero months included.
      const monthly = fullMonths.map((m) => s.byMonth.get(m) ?? 0);
      return ceilToDollar(medianOf(monthly));
    }
    // Early estimate: observed daily rate scaled to an average month.
    return ceilToDollar((s.totalCents * DAYS_PER_MONTH) / spanDays);
  };

  const deptOrder = new Map(RECEIPT_DEPARTMENTS.map((d, i) => [d.id, i]));
  const rows: ProposedCategory[] = proposable
    .map((s) => ({
      dept: s.dept,
      name: departmentLabel(s.dept),
      amountCents: amountFor(s),
      observedTotalCents: s.totalCents,
      basis: basisFor(s),
    }))
    .sort(
      (a, b) =>
        b.amountCents - a.amountCents ||
        (deptOrder.get(a.dept) ?? 99) - (deptOrder.get(b.dept) ?? 99),
    );

  const progress = {
    receipts: facts.receipts.length,
    spanDays,
    proposableDepartments: proposable.length,
  };

  if (hasStructure) {
    return {
      state: 'built',
      cur,
      progress,
      proposals: [],
      update: diffAgainstStructure(rows, structure),
    };
  }

  const unlocked =
    spanDays >= RECEIPT_BUILD_MIN_SPAN_DAYS &&
    facts.receipts.length >= RECEIPT_BUILD_MIN_RECEIPTS &&
    proposable.length >= RECEIPT_BUILD_MIN_DEPARTMENTS;

  return {
    state: unlocked ? 'ready' : 'collecting',
    cur,
    progress,
    proposals: unlocked ? rows : [],
    update: null,
  };
}

/**
 * True only when the schedule occurs exactly ONCE per calendar month, so its
 * per-occurrence `amt` IS the monthly amount the engine may compare against:
 * repeating, monthly (not weekly), an interval of every 1 month
 * (`interval_every` NULL or 1; 3 would be quarterly, 12 annually), and at
 * most one monthly date (2+ dates like [1, 15] spend `amt` each occurrence,
 * 2+ times a month). Anything else must never receive a monthly-computed
 * amount as a revision.
 */
function isPlainMonthlySchedule(schedule: ExistingScheduleLite): boolean {
  return (
    schedule.repeating &&
    !schedule.weekly &&
    (schedule.intervalEvery ?? 1) === 1 &&
    schedule.monthlyDatesCount <= 1
  );
}

/**
 * Update mode (D10): diff the computed rows against the existing structure,
 * proposing only changes. Matching is by category name (case-insensitive,
 * trimmed):
 * - no name match -> a NEW category row;
 * - a matching EXPENSE category with no flows -> also a new-category row
 *   (the apply reuses the category idempotently and adds the flow);
 * - a matching expense category with exactly ONE flow carrying exactly ONE
 *   plain monthly repeating schedule (see {@link isPlainMonthlySchedule}) ->
 *   an amount REVISION when the amounts differ (applied through the
 *   existing flow-update pipeline);
 * - anything else (income/transfer name match, multiple flows, one-time,
 *   weekly, quarterly/other-interval, or multi-date schedules) -> skipped.
 *   The user shaped that structure by hand; a deterministic engine must not
 *   guess at it.
 */
function diffAgainstStructure(
  rows: ProposedCategory[],
  structure: ExistingStructure,
): {
  newCategories: ProposedCategory[];
  amountRevisions: ProposalAmountRevision[];
} {
  const catByName = new Map<string, ExistingCategoryLite>();
  for (const cat of structure.categories) {
    const key = cat.nm.trim().toLowerCase();
    if (!catByName.has(key)) catByName.set(key, cat);
  }
  const flowsByCat = new Map<string, ExistingFlowLite[]>();
  for (const flow of structure.flows) {
    const arr = flowsByCat.get(flow.catId);
    if (arr) arr.push(flow);
    else flowsByCat.set(flow.catId, [flow]);
  }

  const newCategories: ProposedCategory[] = [];
  const amountRevisions: ProposalAmountRevision[] = [];
  for (const row of rows) {
    const match = catByName.get(row.name.trim().toLowerCase());
    if (!match) {
      newCategories.push(row);
      continue;
    }
    if (match.typ !== 'E') continue; // never revise income/transfer structure
    const catFlows = flowsByCat.get(match.id) ?? [];
    if (catFlows.length === 0) {
      newCategories.push(row);
      continue;
    }
    if (catFlows.length !== 1) continue; // ambiguous: user-shaped structure
    const flow = catFlows[0];
    if (flow.schedules.length !== 1) continue;
    const schedule = flow.schedules[0];
    if (!isPlainMonthlySchedule(schedule)) continue;
    if (schedule.amt === row.amountCents) continue; // nothing changed
    amountRevisions.push({
      dept: row.dept,
      categoryName: match.nm,
      categoryId: match.id,
      flowId: flow.id,
      flowName: flow.nm,
      scheduleId: schedule.id,
      currentAmountCents: schedule.amt,
      proposedAmountCents: row.amountCents,
      basis: row.basis,
    });
  }
  return { newCategories, amountRevisions };
}
