/**
 * The open list's trip plan (shopping-list + recipes plan, section 7.2).
 *
 * Loads the per-store comparison and owns the shopper's chosen plan. The
 * choice persists per list on this device (like the first-run card and the
 * close-out banner), so picking a trip at home survives walking into the store
 * and reopening the app.
 *
 * A computed read, not an entity: it never hydrates the reconciled item store,
 * and a failure leaves the list working as a plain list rather than surfacing
 * an error, since the plan is an enhancement over a list that is already
 * usable. It refetches whenever the basket changes in a way that moves the
 * prices: items added or removed, quantities edited, or items checked off (the
 * server prices the unchecked basket).
 */

import { useCallback, useEffect, useState } from 'react';
import type {
  EnrichedShoppingListItem,
  ListStoreComparison,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { shoppingListApiService } from '../services/ShoppingListApiService';
import type { TripPlan } from '../components/TripPlanBar';

const storageKey = (listId: string) => `shopping.trip.${listId}`;

function readStoredPlan(listId: string): TripPlan {
  try {
    const raw = localStorage.getItem(storageKey(listId));
    return raw === 'onestop' || raw === 'split' ? raw : null;
  } catch {
    return null;
  }
}

/** The basket shape that changes a plan: which products, how many, unchecked. */
export function basketSignature(items: EnrichedShoppingListItem[]): string {
  return items
    .filter((i) => !i.chk)
    .map((i) => `${i.prod ?? i.id}:${i.qty ?? 1}`)
    .join('|');
}

export function useTripPlan(
  budgetId: string,
  listId: string,
  signature: string,
) {
  const [comparison, setComparison] = useState<ListStoreComparison | null>(
    null,
  );
  const [plan, setPlanState] = useState<TripPlan>(() => readStoredPlan(listId));

  // A different list has its own remembered plan.
  useEffect(() => {
    setPlanState(readStoredPlan(listId));
  }, [listId]);

  useEffect(() => {
    let cancelled = false;
    void shoppingListApiService
      .getStoreComparison(budgetId, listId)
      .then((result) => {
        if (!cancelled) setComparison(result);
      })
      .catch(() => {
        if (!cancelled) setComparison(null);
      });
    return () => {
      cancelled = true;
    };
  }, [budgetId, listId, signature]);

  const setPlan = useCallback(
    (next: TripPlan) => {
      setPlanState(next);
      try {
        if (next) localStorage.setItem(storageKey(listId), next);
        else localStorage.removeItem(storageKey(listId));
      } catch {
        // Private mode: the choice holds for this session only.
      }
    },
    [listId],
  );

  // A remembered plan cannot apply to a basket the app can no longer compare
  // (a store aged out, items changed), so it reads as no plan until it can.
  const activePlan: TripPlan = comparison?.state === 'ready' ? plan : null;

  return { comparison, plan: activePlan, setPlan };
}
