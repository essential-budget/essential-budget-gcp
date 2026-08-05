/**
 * Canonical "load a budget's calculated events" helper (receipt itemized-association
 * slice 3a). Three callers already inline this exact block (bill-due-digest,
 * receipt-suggest, receipt-itemized-posting): fetch the budget's Flows + event
 * change records + accounts + categories, then run the SHARED `calculateFlowEvents`
 * (the same occurrence math the planner uses). This extracts ONE copy so the
 * association service does not add a fourth; converging the existing three onto it
 * is left to the slices that already edit those files (the posting service is a
 * money-path tripwire, so it is not touched here).
 *
 * RLS rides on the repositories (each `findByBudgetId` carries the atomic
 * budget_access read check). pgUserId is used for ALL DB ops; the optional
 * RepositoryOptions only carries firebaseUid (SSE) + an injectable sql client.
 */

import {
  calculateFlowEvents,
  calculateEventDateRange,
} from '@my-eb-app/shared';
import type { Flow, FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import type { RepositoryOptions } from '../../repositories/base.repository';
import { loadBudgetData } from '../budget-data.loader';

/** Injectable seam (tests pass a fake `calc`; production uses the shared math). */
export interface BudgetEventDeps {
  calc: typeof calculateFlowEvents;
}

const DEFAULT_DEPS: BudgetEventDeps = { calc: calculateFlowEvents };

/** The budget's valid Flows plus its calculated events over the horizon. */
export interface BudgetFlowEvents {
  flows: Flow[];
  events: FlowEvent[];
}

/**
 * Compute a budget's events over a forecast horizon, returning the Flows used too
 * (callers that show event-less Flows reuse them instead of re-fetching).
 * `forecastMonths` is short for receipt callers: they only need the period covering
 * a past/near date, and the calculator backfills from each schedule's start.
 */
export async function loadBudgetFlowEvents(
  pgUserId: string,
  budgetId: string,
  opts: { forecastMonths: number },
  repoOptions?: RepositoryOptions,
  deps: BudgetEventDeps = DEFAULT_DEPS,
): Promise<BudgetFlowEvents> {
  // The four-repository fan-out lives in the shared budget-data loader (and
  // its budgetDataLoaderDeps seam); duplicating it here is what CLAUDE.md
  // rule 2 exists to prevent, and the seam is what keeps this loader's tests
  // independent of process-global module-mock state (D-035).
  const {
    flows: flowsRaw,
    changes,
    accounts,
    categories,
  } = await loadBudgetData(pgUserId, budgetId, repoOptions);
  // transformToFrontend can drop invalid rows to null; the calculator needs Flows.
  const flows = (flowsRaw as (Flow | null)[]).filter(
    (f): f is Flow => f != null,
  );
  const events = deps
    .calc({
      // The shared calculator keeps its legacy `items` input key until its
      // owning slice renames that surface; the values are the budget's Flows.
      flows,
      changes,
      accounts,
      categories,
      forecastMonths: opts.forecastMonths,
    })
    .map(withAssociationWindow);
  return { flows, events };
}

/**
 * The calculator carries period bounds only on events of flows marked Due
 * Over a Date Range (the display setting), but association needs a window on
 * EVERY event: a receipt's purchase date must select the right occurrence of
 * a dated bill too. Fill the same schedule-derived range (reusing the
 * calculator's own math, never duplicating it) on any event missing it.
 */
function withAssociationWindow(event: FlowEvent): FlowEvent {
  if (event.periodStart || !event.schedule) return event;
  const period = calculateEventDateRange(event.schedule, new Date(event.payOn));
  if (!period) return event;
  return { ...event, periodStart: period.start, periodEnd: period.end };
}
