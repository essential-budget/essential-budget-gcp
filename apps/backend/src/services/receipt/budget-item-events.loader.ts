/**
 * Canonical "load a budget's calculated events" helper (receipt itemized-association
 * slice 3a). Three callers already inline this exact block (bill-due-digest,
 * receipt-suggest, receipt-itemized-posting): fetch the budget's Items + event
 * change records + accounts + categories, then run the SHARED `calculateItemEvents`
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
  calculateItemEvents,
  calculatePeriodForTrackingEvent,
} from '@my-eb-app/shared';
import type { Item, ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import type { RepositoryOptions } from '../../repositories/base.repository';
import { createItemRepository } from '../../repositories/item.repository';
import { createItemEventChangeRepository } from '../../repositories/item-event-change.repository';
import { createAccountRepository } from '../../repositories/account.repository';
import { createCategoryRepository } from '../../repositories/category.repository';

/** Injectable seam (tests pass a fake `calc`; production uses the shared math). */
export interface BudgetEventDeps {
  calc: typeof calculateItemEvents;
}

const DEFAULT_DEPS: BudgetEventDeps = { calc: calculateItemEvents };

/** The budget's valid Items plus its calculated events over the horizon. */
export interface BudgetItemEvents {
  items: Item[];
  events: ItemEvent[];
}

/**
 * Compute a budget's events over a forecast horizon, returning the Items used too
 * (callers that show event-less Items reuse them instead of re-fetching).
 * `forecastMonths` is short for receipt callers: they only need the period covering
 * a past/near date, and the calculator backfills from each schedule's start.
 */
export async function loadBudgetItemEvents(
  pgUserId: string,
  budgetId: string,
  opts: { forecastMonths: number },
  repoOptions?: RepositoryOptions,
  deps: BudgetEventDeps = DEFAULT_DEPS,
): Promise<BudgetItemEvents> {
  const [itemsRaw, changes, accounts, categories] = await Promise.all([
    createItemRepository(repoOptions).findByBudgetId(pgUserId, budgetId),
    createItemEventChangeRepository(repoOptions).findByBudgetId(
      pgUserId,
      budgetId,
    ),
    createAccountRepository(repoOptions).findByBudgetId(pgUserId, budgetId),
    createCategoryRepository(repoOptions).findByBudgetId(pgUserId, budgetId),
  ]);
  // transformToFrontend can drop invalid rows to null; the calculator needs Items.
  const items = itemsRaw.filter((i): i is Item => i != null);
  const events = deps
    .calc({
      items,
      changes,
      accounts,
      categories,
      forecastMonths: opts.forecastMonths,
    })
    .map(withTrackingPeriod);
  return { items, events };
}

/**
 * The calculator computes period bounds ONLY for already-tracking items, but the
 * association flow turns tracking ON at confirm (D4) and must select an event for
 * an Item BEFORE it tracks. Fill the SAME schedule-derived period (reusing the
 * calculator's own math, never duplicating it) on any event missing it, so
 * receipt-date -> event selection works whether or not the Item tracks yet.
 */
function withTrackingPeriod(event: ItemEvent): ItemEvent {
  if (event.periodStart || !event.schedule) return event;
  const period = calculatePeriodForTrackingEvent(
    event.schedule,
    new Date(event.payOn),
  );
  if (!period) return event;
  return { ...event, periodStart: period.start, periodEnd: period.end };
}
