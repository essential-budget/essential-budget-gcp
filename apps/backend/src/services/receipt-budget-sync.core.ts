/**
 * Pure logic for the Sync proposal job (receipt-based budgeting v2, slice S4;
 * decisions E1/E2/E4/E6/E8). DB-free and fixture-testable: the service does
 * the RLS reads and hands the rows here.
 *
 * Three responsibilities:
 *
 * 1. BUILD INPUT assembly (`composeBuildInput`): the user's chart + existing
 *    expense flows + the residue, in a DETERMINISTIC order. Order matters
 *    twice: it is the prompt's numbering (what the model references) and it
 *    feeds `hashReceiptBudgetBuildInput` (E8's cache key), so it must never
 *    depend on database row order.
 *
 * 2. EVIDENCE allocation (`computeFlowEvidence`): which receipts feed which
 *    flow, using the SAME paid-total allocation the Spending report and the
 *    old department engine use (`allocateExactly` by non-discount line
 *    weights; a lineless receipt lands wholesale on its merchant's flow).
 *    Product routings (stored `product_budget_mappings` + this build's
 *    product rules) take a line out of its merchant's bucket - one line, one
 *    home, exactly like posting.
 *
 * 3. AMOUNTS (E6, `computeSyncAmount`): a flow's planned amount derives from
 *    the last RECEIPT_SYNC_AMOUNT_PERIODS periods of the flow's OWN proposed
 *    cadence, anchored at the flow's newest evidence date (never the clock).
 *    - 'variable': the average over the fully covered trailing periods
 *      (zero periods included - a typical period, not a typical spending
 *      period).
 *    - 'fixed': the newest period's observed spend (a price hike must not be
 *      averaged into a number that was never billed).
 *    - Evidence shorter than one full period: the observed spend, UNSCALED.
 *      This deliberately replaces the daily-rate scaling that produced the
 *      short-span 30x over-estimates (the defect E6 retires); a low early
 *      number that the next sync revises beats a fabricated large one.
 *    Amounts round UP to the next whole dollar, in cents.
 */

import {
  RECEIPT_SYNC_AMOUNT_PERIODS,
  type BuildCadence,
  type ReceiptSyncProposal,
  type SyncFlowBasis,
  type SyncProposalRule,
  type SyncUpdate,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { allocateExactly, type ReportFacts } from './receipt-reports.compute';
import type { ExistingStructure } from './receipt-budget-structure';
import type {
  ReceiptBudgetBuildInput,
  ValidatedReceiptBudgetBuild,
} from './receipt-budget-build.core';
import type {
  ResidueComputation,
  SyncRuleLite,
} from './receipt-budget-residue.core';
import { minusDays } from '../utils/date-only';

// --- build input (deterministic order: prompt numbering + cache key) --------

/** Code-point ordering, NOT localeCompare: this order feeds the prompt
 * numbering AND the residue hash, so it must be identical on every machine
 * and locale (ICU differences would silently break cache hits). The update
 * diff (S6) reuses it so its wire order is deterministic too. */
export const byNameThenId = <T extends { nm: string; id: string }>(
  a: T,
  b: T,
) => (a.nm < b.nm ? -1 : a.nm > b.nm ? 1 : a.id < b.id ? -1 : 1);

/**
 * The complete model/build input (E2: the user's chart rides along on EVERY
 * build). Categories are ordered parents-first (each top-level category
 * followed by its subcategories), then alphabetically - stable regardless of
 * database row order, so identical state always produces an identical prompt
 * AND an identical residue hash. Only expense flows are listed: they are the
 * only legal routing targets, so the model never sees an unroutable option.
 */
export function composeBuildInput(
  structure: ExistingStructure,
  residue: ResidueComputation,
): ReceiptBudgetBuildInput {
  const catById = new Map(structure.categories.map((c) => [c.id, c]));
  const topLevel = structure.categories
    .filter((c) => (c.parentId ?? null) === null)
    .sort(byNameThenId);
  const childrenOf = new Map<string, typeof topLevel>();
  for (const category of structure.categories) {
    const parentId = category.parentId ?? null;
    if (parentId === null) continue;
    const siblings = childrenOf.get(parentId);
    if (siblings) siblings.push(category);
    else childrenOf.set(parentId, [category]);
  }

  const categories: ReceiptBudgetBuildInput['categories'] = [];
  for (const parent of topLevel) {
    categories.push({
      id: parent.id,
      nm: parent.nm,
      parentId: null,
      typ: parent.typ,
    });
    for (const child of (childrenOf.get(parent.id) ?? []).sort(byNameThenId)) {
      categories.push({
        id: child.id,
        nm: child.nm,
        parentId: parent.id,
        typ: child.typ,
      });
    }
  }
  // A subcategory whose parent is not in the chart (defensive: should not
  // exist) still has to appear somewhere deterministic - append it last.
  const placed = new Set(categories.map((c) => c.id));
  for (const orphan of structure.categories
    .filter((c) => !placed.has(c.id))
    .sort(byNameThenId)) {
    categories.push({
      id: orphan.id,
      nm: orphan.nm,
      parentId: orphan.parentId ?? null,
      typ: orphan.typ,
    });
  }

  const flows = structure.flows
    .filter((flow) => catById.get(flow.catId)?.typ === 'E')
    .sort(byNameThenId)
    .map((flow) => ({
      id: flow.id,
      nm: flow.nm,
      categoryNm: catById.get(flow.catId)?.nm ?? '',
      typ: 'E',
    }));

  return {
    categories,
    flows,
    merchants: residue.merchants,
    products: residue.products,
  };
}

// --- evidence allocation ----------------------------------------------------

/** Where evidence routes: an existing flow or a proposed flow (by ref). */
export type EvidenceTargetKey = `existing:${string}` | `new:${number}`;

export interface RoutingView {
  /** merchant key -> target (stored routing rules + this build's rules). */
  merchantTargets: Map<string, EvidenceTargetKey>;
  /** product canonical -> target (stored mappings + this build's rules). */
  productTargets: Map<string, EvidenceTargetKey>;
}

/**
 * The DURABLE routing view: stored merchant routing rules + stored product
 * mappings only. This is what the budget routes TODAY - the update diff
 * (S6) reads exactly this view, so a proposed-but-unconfirmed build can
 * never move an existing flow's numbers. Stored merchant SKIP rules route
 * nothing.
 */
export function composeDurableRoutingView(
  storedRules: readonly SyncRuleLite[],
  mappedProductFlows: ReadonlyMap<string, string>,
): RoutingView {
  const merchantTargets = new Map<string, EvidenceTargetKey>();
  const productTargets = new Map<string, EvidenceTargetKey>();
  for (const rule of storedRules) {
    if (rule.kind === 'M' && rule.flowId !== null) {
      merchantTargets.set(rule.key, `existing:${rule.flowId}`);
    }
  }
  for (const [prod, flowId] of mappedProductFlows) {
    productTargets.set(prod, `existing:${flowId}`);
  }
  return { merchantTargets, productTargets };
}

/**
 * Compose the routing view from the stored state plus a validated build.
 * Stored merchant SKIP rules and the build's skip verdicts route nothing.
 * The two sides never collide on a key: the residue (what the build ruled
 * on) is by definition the keys the stored state does NOT cover.
 */
export function composeRoutingView(
  storedRules: readonly SyncRuleLite[],
  mappedProductFlows: ReadonlyMap<string, string>,
  build: ValidatedReceiptBudgetBuild,
): RoutingView {
  const { merchantTargets, productTargets } = composeDurableRoutingView(
    storedRules,
    mappedProductFlows,
  );
  for (const rule of build.rules) {
    const target: EvidenceTargetKey | null =
      rule.existingFlowId !== null
        ? `existing:${rule.existingFlowId}`
        : rule.newFlowIndex !== null
          ? `new:${rule.newFlowIndex}`
          : null;
    if (target === null) continue; // skip verdict
    if (rule.kind === 'merchant') merchantTargets.set(rule.key, target);
    else productTargets.set(rule.key, target);
  }
  return { merchantTargets, productTargets };
}

/** A receipt line's contribution to an evidence target (composition detail
 * for the S5 backfill's provenance snapshots; raw line price, not the
 * fee-inclusive share). */
export interface FlowEvidenceLine {
  /** receipt_line_items.id; absent when the facts row carried no id. */
  lineId?: string;
  nm?: string;
  prod?: string;
  cents: number;
}

export interface FlowEvidenceEntry {
  rcptId: string;
  date: string; // 'YYYY-MM-DD'
  cents: number;
  /** The receipt lines that routed here (empty for lineless receipts landing
   * wholesale on their merchant's target). */
  lines: FlowEvidenceLine[];
}

/**
 * Allocate every receipt's PAID total across evidence targets: each
 * non-discount line weighs toward its product's target (if routed) or its
 * receipt merchant's target; unrouted weight is dropped. Lineless receipts
 * land wholesale on the merchant's target. Exact allocation via largest
 * remainder - the same arithmetic the Spending report uses, so the proposal
 * can never disagree with the reports about what a receipt cost.
 */
export function computeFlowEvidence(
  facts: ReportFacts,
  routing: RoutingView,
): Map<EvidenceTargetKey, FlowEvidenceEntry[]> {
  const linesByReceipt = new Map<string, ReportFacts['lines']>();
  for (const line of facts.lines) {
    const arr = linesByReceipt.get(line.rcptId);
    if (arr) arr.push(line);
    else linesByReceipt.set(line.rcptId, [line]);
  }

  const UNROUTED = '__unrouted__';
  const evidence = new Map<EvidenceTargetKey, FlowEvidenceEntry[]>();
  const add = (target: EvidenceTargetKey, entry: FlowEvidenceEntry) => {
    const arr = evidence.get(target);
    if (arr) arr.push(entry);
    else evidence.set(target, [entry]);
  };

  for (const receipt of facts.receipts) {
    const merchantTarget = routing.merchantTargets.get(receipt.merchant);
    const lines = (linesByReceipt.get(receipt.id) ?? []).filter(
      (l) => !l.isDiscount && l.totalCents > 0,
    );
    if (lines.length === 0) {
      if (merchantTarget && receipt.totalCents > 0) {
        add(merchantTarget, {
          rcptId: receipt.id,
          date: receipt.date,
          cents: receipt.totalCents,
          lines: [],
        });
      }
      continue;
    }
    const weights = new Map<string, number>();
    const linesByTarget = new Map<string, FlowEvidenceLine[]>();
    for (const line of lines) {
      const target =
        (line.prod !== null
          ? routing.productTargets.get(line.prod)
          : undefined) ??
        merchantTarget ??
        UNROUTED;
      weights.set(target, (weights.get(target) ?? 0) + line.totalCents);
      const detail: FlowEvidenceLine = {
        ...(line.id !== undefined && { lineId: line.id }),
        ...(line.name !== null && { nm: line.name }),
        ...(line.prod !== null && { prod: line.prod }),
        cents: line.totalCents,
      };
      const arr = linesByTarget.get(target);
      if (arr) arr.push(detail);
      else linesByTarget.set(target, [detail]);
    }
    const allocation = allocateExactly(
      Math.max(0, receipt.totalCents),
      weights,
    );
    for (const [target, cents] of allocation) {
      if (target === UNROUTED || cents <= 0) continue;
      add(target as EvidenceTargetKey, {
        rcptId: receipt.id,
        date: receipt.date,
        cents,
        lines: linesByTarget.get(target) ?? [],
      });
    }
  }
  return evidence;
}

// --- cadence periods (E6) ---------------------------------------------------

/** `date` moved back by `months` calendar months, day-of-month clamped to
 * the target month's length (May 31 - 1 month -> Apr 30). */
export function minusMonthsClamped(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const total = y * 12 + (m - 1) - months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total - targetYear * 12; // 0-based
  const lastDay = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0),
  ).getUTCDate();
  const day = Math.min(d, lastDay);
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** `anchor` stepped back `k` periods of `cadence` (k = 0 returns `anchor`). */
export function stepBackPeriods(
  anchor: string,
  cadence: BuildCadence,
  k: number,
): string {
  if (k === 0) return anchor;
  if (cadence === 'weekly') return minusDays(anchor, 7 * k);
  const months = cadence === 'monthly' ? 1 : cadence === 'quarterly' ? 3 : 12;
  return minusMonthsClamped(anchor, months * k);
}

// --- amounts (E6) -----------------------------------------------------------

/** Round cents UP to the next whole dollar (user-facing amounts). */
export function ceilToDollar(cents: number): number {
  return Math.ceil(cents / 100) * 100;
}

export interface SyncAmount {
  amountCents: number;
  basis: SyncFlowBasis;
}

/**
 * The E6 amount for one flow's evidence. Periods are counted back from the
 * flow's NEWEST evidence date; period k covers (anchor - k periods,
 * anchor - (k-1) periods]. A period is COVERED when it lies entirely within
 * the budget's observable receipt history (i.e. its start is on/after the
 * day before `earliestObserved`); coverage is monotone, so the covered
 * periods are always the newest ones.
 */
export function computeSyncAmount(
  cadence: BuildCadence,
  amountBasis: 'fixed' | 'variable',
  entries: readonly FlowEvidenceEntry[],
  earliestObserved: string,
): SyncAmount {
  if (entries.length === 0) {
    return {
      amountCents: 0,
      basis: {
        receipts: 0,
        firstDate: null,
        lastDate: null,
        coveredPeriods: 0,
        periodTotalsCents: [],
        observedTotalCents: 0,
      },
    };
  }

  let first = entries[0].date;
  let anchor = entries[0].date;
  let observedTotalCents = 0;
  const receiptIds = new Set<string>();
  for (const entry of entries) {
    if (entry.date < first) first = entry.date;
    if (entry.date > anchor) anchor = entry.date;
    observedTotalCents += entry.cents;
    receiptIds.add(entry.rcptId);
  }

  const bounds: string[] = [];
  for (let k = 0; k <= RECEIPT_SYNC_AMOUNT_PERIODS; k++) {
    bounds.push(stepBackPeriods(anchor, cadence, k));
  }
  const totals = new Array<number>(RECEIPT_SYNC_AMOUNT_PERIODS).fill(0);
  for (const entry of entries) {
    for (let k = 1; k <= RECEIPT_SYNC_AMOUNT_PERIODS; k++) {
      if (entry.date > bounds[k] && entry.date <= bounds[k - 1]) {
        totals[k - 1] += entry.cents;
        break;
      }
    }
  }

  const coverageFloor = minusDays(earliestObserved, 1);
  let coveredPeriods = 0;
  for (let k = 1; k <= RECEIPT_SYNC_AMOUNT_PERIODS; k++) {
    if (bounds[k] >= coverageFloor) coveredPeriods = k;
    else break;
  }

  // 'fixed': the newest period is the number that is actually billed.
  // 'variable': average over the covered trailing periods (zeros included);
  // with no fully covered period, the observed (partial-period) spend as-is -
  // never scaled (the 30x short-span class E6 retires).
  let raw: number;
  if (amountBasis === 'fixed' || coveredPeriods === 0) {
    raw = totals[0];
  } else {
    let sum = 0;
    for (let k = 0; k < coveredPeriods; k++) sum += totals[k];
    raw = sum / coveredPeriods;
  }

  return {
    amountCents: ceilToDollar(raw),
    basis: {
      receipts: receiptIds.size,
      firstDate: first,
      lastDate: anchor,
      coveredPeriods,
      periodTotalsCents: totals.slice(0, Math.max(coveredPeriods, 1)),
      observedTotalCents,
    },
  };
}

// --- proposal assembly ------------------------------------------------------

/**
 * The S7 backdate/History preview for one proposed flow, computed from its
 * evidence dates. INJECTED by the service (a closure over the apply's own
 * `planScheduleBackdate`, `receipt-budget-apply.core.ts`) so the preview is
 * the apply's arithmetic by construction - this module cannot import the
 * apply core (it imports from here), and re-deriving the grid here would be
 * the drift bug the injection prevents.
 */
export type SyncHistoryPreviewFn = (
  cadence: BuildCadence,
  evidenceDates: readonly string[],
) => { backdatedEvents: number; resolvedPeriods: number };

/**
 * Assemble the wire proposal from a validated build: resolved categories and
 * flows, deterministic E6 amounts, the backdate/History preview per flow
 * (S7), the rule list (skips included) with display names from the residue
 * evidence, and the update-mode diff for existing flows (S6, computed by the
 * caller from DURABLE routing state).
 */
export function assembleReceiptSyncProposal(
  facts: ReportFacts,
  cur: string,
  build: ValidatedReceiptBudgetBuild,
  storedRules: readonly SyncRuleLite[],
  mappedProductFlows: ReadonlyMap<string, string>,
  residue: ResidueComputation,
  residueHash: string,
  model: string | null,
  update: SyncUpdate,
  historyPreview: SyncHistoryPreviewFn,
): ReceiptSyncProposal {
  const routing = composeRoutingView(storedRules, mappedProductFlows, build);
  const evidence = computeFlowEvidence(facts, routing);

  let earliest: string | null = null;
  for (const receipt of facts.receipts) {
    if (earliest === null || receipt.date < earliest) earliest = receipt.date;
  }

  const merchantNames = new Map(
    residue.merchants.map((m) => [m.merchant, m.nm]),
  );
  const productNames = new Map(residue.products.map((p) => [p.product, p.nm]));

  const rules: SyncProposalRule[] = build.rules.map((rule) => ({
    kind: rule.kind,
    key: rule.key,
    name:
      (rule.kind === 'merchant'
        ? merchantNames.get(rule.key)
        : productNames.get(rule.key)) ?? rule.key,
    existingFlowId: rule.existingFlowId,
    newFlowRef: rule.newFlowIndex,
  }));

  return {
    residueHash,
    model,
    cur,
    newCategories: build.newCategories.map((category) => ({
      ref: category.index,
      name: category.name,
      parentCategoryId: category.parentCategoryId,
      parentRef: category.parentNewIndex,
    })),
    flows: build.flows.map((flow) => {
      const entries = evidence.get(`new:${flow.index}`) ?? [];
      const { amountCents, basis } = computeSyncAmount(
        flow.cadence,
        flow.amountBasis,
        entries,
        earliest ?? '1970-01-01',
      );
      return {
        ref: flow.index,
        name: flow.name,
        categoryId: flow.categoryId,
        newCategoryRef: flow.newCategoryIndex,
        cadence: flow.cadence,
        amountBasis: flow.amountBasis,
        amountCents,
        basis,
        history: historyPreview(
          flow.cadence,
          entries.map((entry) => entry.date),
        ),
      };
    }),
    rules,
    update,
  };
}

/** The empty "caught up" proposal (zero residue: nothing NEW to place).
 * Update mode still runs (S6): a fully ruled budget can still owe amount
 * revisions and obsolete flags on its existing flows. */
export function emptyReceiptSyncProposal(
  cur: string,
  residueHash: string,
  update: SyncUpdate,
): ReceiptSyncProposal {
  return {
    residueHash,
    model: null,
    cur,
    newCategories: [],
    flows: [],
    rules: [],
    update,
  };
}
