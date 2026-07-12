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
  calculatePeriodForTrackingEvent,
} from '@my-eb-app/shared';
import type { Flow, FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import type { RepositoryOptions } from '../../repositories/base.repository';
import { createFlowRepository } from '../../repositories/flow.repository';
import { createFlowEventChangeRepository } from '../../repositories/flow-event-change.repository';
import { createAccountRepository } from '../../repositories/account.repository';
import { createCategoryRepository } from '../../repositories/category.repository';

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
  const [flowsRaw, changes, accounts, categories] = await Promise.all([
    createFlowRepository(repoOptions).findByBudgetId(pgUserId, budgetId),
    createFlowEventChangeRepository(repoOptions).findByBudgetId(
      pgUserId,
      budgetId,
    ),
    createAccountRepository(repoOptions).findByBudgetId(pgUserId, budgetId),
    createCategoryRepository(repoOptions).findByBudgetId(pgUserId, budgetId),
  ]);
  // transformToFrontend can drop invalid rows to null; the calculator needs Flows.
  const flows = flowsRaw.filter((f): f is Flow => f != null);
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
    .map(withTrackingPeriod);
  return { flows, events };
}

/**
 * The calculator computes period bounds ONLY for already-tracking flows, but the
 * association flow turns tracking ON at confirm (D4) and must select an event for
 * a Flow BEFORE it tracks. Fill the SAME schedule-derived period (reusing the
 * calculator's own math, never duplicating it) on any event missing it, so
 * receipt-date -> event selection works whether or not the Flow tracks yet.
 */
function withTrackingPeriod(event: FlowEvent): FlowEvent {
  if (event.periodStart || !event.schedule) return event;
  const period = calculatePeriodForTrackingEvent(
    event.schedule,
    new Date(event.payOn),
  );
  if (!period) return event;
  return { ...event, periodStart: period.start, periodEnd: period.end };
}
