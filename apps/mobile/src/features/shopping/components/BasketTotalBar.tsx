/**
 * Live basket bar (shopping-list + recipes plan, section 7.2; cold-start doc
 * section 5).
 *
 * States, and it NEVER shows a fabricated $0.00 (cold-start doc section 2):
 *   - nothing priced yet -> renders nothing (a plain list), never a made-up
 *     zero and never a prompt that jumps the user to another tab;
 *   - partially / fully priced -> the running estimated total + an honest
 *     "N not yet priced" count that shrinks as the user scans;
 *   - a trip plan chosen -> that plan's total instead, labelled with where the
 *     shopper is going, so the bar and the plan can never show two different
 *     numbers for the same basket;
 *   - an empty list renders nothing (the page shows its own empty state).
 */

import React from 'react';
import { IonText } from '@ionic/react';
import { NumberUtils } from '@my-eb-app/shared';
import type { BasketSummary } from '@my-eb-app/shared/schemas/budget-tracker';

/** The chosen trip's total, which replaces the plain estimate when set. */
export interface BasketPlanTotal {
  /** Where the shopper is going, e.g. "At Kroger" or "Buying at 2 stores". */
  label: string;
  total: number;
  /** Honest caveat, e.g. "9 of 11 items". */
  note?: string;
}

interface BasketTotalBarProps {
  basket: BasketSummary;
  /** Whether the list has any (unchecked or checked) items at all. */
  hasItems: boolean;
  plan?: BasketPlanTotal;
}

const BasketTotalBar: React.FC<BasketTotalBarProps> = ({
  basket,
  hasItems,
  plan,
}) => {
  if (!hasItems) return null;

  const { total, pricedCount, unpricedCount, cur } = basket;

  // Nothing priced yet: show nothing (a plain list), never a fabricated $0.00
  // or a prompt that jumps the user to another tab. Prices appear here on their
  // own once receipts (or a manual price) give the basket a real total.
  if (pricedCount === 0) return null;

  const label = plan ? plan.label : 'Estimated total';
  const amount = plan ? plan.total : total;
  // With a plan active the plan owns the caveat: the shopper's own unpriced
  // count answers a different question and would contradict the trip's own
  // coverage line.
  const note = plan
    ? plan.note
    : unpricedCount > 0
      ? `${unpricedCount} ${unpricedCount === 1 ? 'item' : 'items'} not yet priced`
      : undefined;

  return (
    <div className="shopping-basket-bar">
      <div className="shopping-basket-bar__total">
        <span className="shopping-basket-bar__label">{label}</span>
        <span className="shopping-basket-bar__amount">
          {NumberUtils.formatCurrency(amount, cur)}
        </span>
      </div>
      {note && (
        <IonText color="medium" className="shopping-basket-bar__pending">
          {note}
        </IonText>
      )}
    </div>
  );
};

export default BasketTotalBar;
