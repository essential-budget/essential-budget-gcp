/**
 * Trip plan (shopping-list + recipes plan, section 7.2).
 *
 * The decision the shopper actually makes before leaving the house: one stop,
 * or two. Both options state their real total from the holder's own per-store
 * receipt history, so the choice is informed rather than a guess, and choosing
 * one regroups the list to match (aisle order for a single store, store
 * sections for a split trip).
 *
 * Deliberately NOT a locked/teaser card: when there are not yet two comparable
 * stores the whole bar is absent and the list is a plain list, the same honesty
 * the basket bar keeps by rendering nothing rather than a fabricated $0.00.
 *
 * Tapping the active plan clears it and returns the list to plain aisle order,
 * which `aria-pressed` announces.
 */

import React from 'react';
import { NumberUtils } from '@my-eb-app/shared';
import type { ListStoreComparison } from '@my-eb-app/shared/schemas/budget-tracker';

/** Which trip the shopper committed to; null = no plan, plain aisle order. */
export type TripPlan = 'onestop' | 'split' | null;

interface TripPlanBarProps {
  comparison: ListStoreComparison;
  plan: TripPlan;
  onChange: (plan: TripPlan) => void;
}

/** Distinct stores the split plan would send the shopper to. */
export function splitStoreCount(comparison: ListStoreComparison): number {
  return new Set(comparison.perItem.map((p) => p.store)).size;
}

const TripPlanBar: React.FC<TripPlanBarProps> = ({
  comparison,
  plan,
  onChange,
}) => {
  const money = (cents: number) =>
    NumberUtils.formatCurrency(cents, comparison.cur);

  const stops = splitStoreCount(comparison);
  // Nothing to choose between: one store carries the whole basket.
  if (comparison.state !== 'ready' || !comparison.cheapestStore || stops < 2) {
    return null;
  }

  const covered = comparison.cheapestStoreCoverage;
  const partial = covered < comparison.pricedCount;
  const saving = comparison.savedBySplitting;
  // Both totals cover only the items the receipts can price, so say how much of
  // the list that is rather than letting the plan read as the whole basket.
  const unpriced = comparison.basketCount - comparison.pricedCount;

  const toggle = (next: Exclude<TripPlan, null>) =>
    onChange(plan === next ? null : next);

  return (
    <div className="shopping-trip">
      <span className="shopping-trip__eyebrow">Your trip</span>
      <div className="shopping-trip__plans">
        <button
          type="button"
          className={`shopping-trip__plan${
            plan === 'onestop' ? ' shopping-trip__plan--active' : ''
          }`}
          aria-pressed={plan === 'onestop'}
          onClick={() => toggle('onestop')}
        >
          <span className="shopping-trip__plan-name">One stop</span>
          <span className="shopping-trip__plan-where">
            {comparison.cheapestStore}
          </span>
          <span className="shopping-trip__plan-total">
            {money(comparison.cheapestStoreTotal)}
          </span>
          {partial && (
            <span className="shopping-trip__plan-note">
              carries {covered} of {comparison.pricedCount}
            </span>
          )}
        </button>

        <button
          type="button"
          className={`shopping-trip__plan${
            plan === 'split' ? ' shopping-trip__plan--active' : ''
          }`}
          aria-pressed={plan === 'split'}
          onClick={() => toggle('split')}
        >
          <span className="shopping-trip__plan-name">{stops} stops</span>
          <span className="shopping-trip__plan-where">
            each item where it is cheapest
          </span>
          <span className="shopping-trip__plan-total">
            {money(comparison.splitTotal)}
          </span>
          {saving > 0 && (
            <span className="shopping-trip__plan-note shopping-trip__plan-note--save">
              save {money(saving)}
            </span>
          )}
        </button>
      </div>
      {unpriced > 0 && (
        <p className="shopping-trip__coverage">
          Priced for {comparison.pricedCount} of {comparison.basketCount} items
          on this list.
        </p>
      )}
    </div>
  );
};

export default TripPlanBar;
