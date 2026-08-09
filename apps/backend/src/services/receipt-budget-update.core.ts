/**
 * Update mode for the AI Sync engine (receipt-based budgeting v2, slice S6;
 * decisions E6 + E9): the successor of the deterministic engine's
 * `diffAgainstStructure`. Pure and DB-free - the sync service hands it the
 * same RLS-scoped reads the proposal job already makes.
 *
 * What it computes, per EXISTING expense flow with a cleanly readable
 * cadence (exactly one schedule shaped weekly / monthly / quarterly /
 * yearly):
 *
 * - AMOUNT REVISIONS (E6): the planned amount recomputed from the last
 *   `RECEIPT_SYNC_AMOUNT_PERIODS` periods of the flow's OWN cadence,
 *   anchored at the flow's newest evidence date. Requires at least one
 *   FULLY covered period: a partial period is weaker information than the
 *   standing user-confirmed amount, so it never drives a revision (the
 *   short-span over-estimate class E6 retired must not come back as a
 *   short-span under-estimate).
 *
 * - OBSOLETE FLAGS (E9): a flow is flagged only after
 *   `RECEIPT_SYNC_OBSOLETE_PERIODS` FULL periods of its own cadence with no
 *   evidence, counted back from the budget's NEWEST receipt - never the
 *   clock. A yearly bill survives two quiet months; a monthly one does not.
 *   An obsolete flow never also gets a revision (its trailing periods are
 *   stale by definition).
 *
 * Evidence comes from the DURABLE routing view only (stored merchant rules
 * + product mappings): a proposed-but-unconfirmed build must never move an
 * existing flow's numbers. Flows the receipts never fed (no routed
 * evidence) are not ours to judge - unchanged from the legacy engine's
 * stance. So is anything user-shaped the cadence reader cannot cleanly
 * interpret (multi-schedule flows, one-time, bi-weekly, multi-date monthly,
 * or other interval shapes): the engine must not guess at it.
 *
 * Existing flows carry no fixed/variable classification (that is a model
 * output for NEW flows), so revisions always use the E6 'variable' arm: the
 * average of the covered trailing periods, zeros included. A bill with
 * identical periods degenerates to exactly the billed amount, and after a
 * price change subsequent syncs converge on the new price.
 */

import {
  RECEIPT_SYNC_OBSOLETE_PERIODS,
  type BuildCadence,
  type SyncAmountRevision,
  type SyncObsoleteFlow,
  type SyncUpdate,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  byNameThenId,
  composeDurableRoutingView,
  computeFlowEvidence,
  computeSyncAmount,
  stepBackPeriods,
} from './receipt-budget-sync.core';
import type {
  ExistingScheduleLite,
  ExistingStructure,
} from './receipt-budget-structure';
import type { ReportFacts } from './receipt-reports.compute';
import type { SyncRuleLite } from './receipt-budget-residue.core';

/** Display cap for `quietPeriods` (a weekly flow quiet for years does not
 * need an exact count, and the loop must be bounded). */
const QUIET_PERIODS_CAP = 99;

/**
 * The flow's own cadence, read from its schedule shape - or null when the
 * shape has no clean cadence reading and update mode must leave the flow
 * alone: one-time, bi-weekly (weekly every 2+), multi-date monthly (2+
 * `schedule_monthly_dates` rows spend `amt` each, so the per-occurrence
 * amount is not the period total), and month intervals other than 1/3/12.
 */
export function scheduleCadence(
  schedule: ExistingScheduleLite,
): BuildCadence | null {
  if (!schedule.repeating) return null;
  if (schedule.weekly) {
    return (schedule.intervalEvery ?? 1) === 1 ? 'weekly' : null;
  }
  if (schedule.monthlyDatesCount > 1) return null;
  const every = schedule.intervalEvery ?? 1;
  if (every === 1) return 'monthly';
  if (every === 3) return 'quarterly';
  if (every === 12) return 'yearly';
  return null;
}

/** The empty diff (unbuilt budgets, and the no-receipts case where there is
 * no recency anchor to judge anything against). */
export function emptySyncUpdate(): SyncUpdate {
  return { amountRevisions: [], obsoleteFlows: [] };
}

/**
 * The update-mode diff (S6): amount revisions (E6) and obsolete flags (E9)
 * for the budget's existing flows, computed from durable routing state.
 * Deterministic: flows are visited in code-point name order (the same
 * comparator the build input uses), so the wire order never depends on
 * database row order.
 */
export function computeSyncUpdate(
  facts: ReportFacts,
  structure: ExistingStructure,
  storedRules: readonly SyncRuleLite[],
  mappedProductFlows: ReadonlyMap<string, string>,
): SyncUpdate {
  // No receipts: no evidence and no recency anchor - nothing can read as
  // obsolete and nothing can drive a revision.
  if (facts.receipts.length === 0) return emptySyncUpdate();

  let newestReceiptDate = facts.receipts[0].date;
  let earliestObserved = facts.receipts[0].date;
  for (const receipt of facts.receipts) {
    if (receipt.date > newestReceiptDate) newestReceiptDate = receipt.date;
    if (receipt.date < earliestObserved) earliestObserved = receipt.date;
  }

  const routing = composeDurableRoutingView(storedRules, mappedProductFlows);
  const evidence = computeFlowEvidence(facts, routing);
  const catById = new Map(structure.categories.map((c) => [c.id, c]));

  const amountRevisions: SyncAmountRevision[] = [];
  const obsoleteFlows: SyncObsoleteFlow[] = [];
  for (const flow of [...structure.flows].sort(byNameThenId)) {
    const category = catById.get(flow.catId);
    // Expense flows only: income/transfer structure is never revised.
    if (!category || category.typ !== 'E') continue;
    // User-shaped structure the cadence reader cannot cleanly interpret is
    // left alone (legacy stance, widened from monthly-only to any cadence).
    if (flow.schedules.length !== 1) continue;
    const schedule = flow.schedules[0];
    const cadence = scheduleCadence(schedule);
    if (cadence === null) continue;

    // Never receipt-fed (no durable routing, or routed but nothing eligible
    // ever arrived): not ours to judge.
    const entries = evidence.get(`existing:${flow.id}`);
    if (!entries || entries.length === 0) continue;

    let lastReceiptDate = entries[0].date;
    for (const entry of entries) {
      if (entry.date > lastReceiptDate) lastReceiptDate = entry.date;
    }

    // E9: count FULL quiet periods of the flow's own cadence back from the
    // budget's newest receipt. Quiet period k is proven when the boundary
    // k periods back still lies after the flow's newest evidence.
    let quietPeriods = 0;
    while (
      quietPeriods < QUIET_PERIODS_CAP &&
      stepBackPeriods(newestReceiptDate, cadence, quietPeriods + 1) >
        lastReceiptDate
    ) {
      quietPeriods += 1;
    }
    if (quietPeriods >= RECEIPT_SYNC_OBSOLETE_PERIODS) {
      obsoleteFlows.push({
        flowId: flow.id,
        flowName: flow.nm,
        categoryId: category.id,
        categoryName: category.nm,
        scheduleId: schedule.id,
        cadence,
        currentAmountCents: schedule.amt,
        lastReceiptDate,
        quietPeriods,
      });
      continue; // stale evidence must not also drive a revision
    }

    // E6: recompute from the trailing periods of the flow's own cadence.
    const { amountCents, basis } = computeSyncAmount(
      cadence,
      'variable',
      entries,
      earliestObserved,
    );
    // At least one FULLY covered period, or the standing amount wins.
    if (basis.coveredPeriods < 1) continue;
    if (amountCents === schedule.amt) continue; // nothing changed
    amountRevisions.push({
      flowId: flow.id,
      flowName: flow.nm,
      categoryId: category.id,
      categoryName: category.nm,
      scheduleId: schedule.id,
      cadence,
      currentAmountCents: schedule.amt,
      proposedAmountCents: amountCents,
      basis,
    });
  }

  return { amountRevisions, obsoleteFlows };
}
