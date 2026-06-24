/**
 * Live basket bar (shopping-list + recipes plan, section 7.2; cold-start doc
 * section 5).
 *
 * Three states, and it NEVER shows a fabricated $0.00 (cold-start doc section 2):
 *   - nothing priced yet -> "Scan a receipt to start seeing what your basket
 *     costs" with a scan affordance (the conversion nudge at the point of
 *     absence);
 *   - partially / fully priced -> the running estimated total + an honest
 *     "N not yet priced" count that shrinks as the user scans;
 *   - an empty list renders nothing (the page shows its own empty state).
 */

import React from 'react';
import { IonButton, IonText } from '@ionic/react';
import { NumberUtils } from '@my-eb-app/shared';
import type { BasketSummary } from '@my-eb-app/shared/schemas/budget-tracker';

interface BasketTotalBarProps {
  basket: BasketSummary;
  /** Whether the list has any (unchecked or checked) items at all. */
  hasItems: boolean;
  /** Opens the scan flow (the cold-start nudge). */
  onScan?: () => void;
}

const BasketTotalBar: React.FC<BasketTotalBarProps> = ({
  basket,
  hasItems,
  onScan,
}) => {
  if (!hasItems) return null;

  const { total, pricedCount, unpricedCount, cur } = basket;

  // Nothing priced yet: a nudge, not a zero.
  if (pricedCount === 0) {
    return (
      <div className="shopping-basket-bar shopping-basket-bar--empty">
        <IonText color="medium" className="shopping-basket-bar__nudge">
          Scan a receipt to start seeing what your basket costs.
        </IonText>
        {onScan && (
          <IonButton
            size="small"
            fill="clear"
            onClick={onScan}
            className="shopping-basket-bar__scan"
          >
            Scan
          </IonButton>
        )}
      </div>
    );
  }

  return (
    <div className="shopping-basket-bar">
      <div className="shopping-basket-bar__total">
        <span className="shopping-basket-bar__label">Estimated total</span>
        <span className="shopping-basket-bar__amount">
          {NumberUtils.formatCurrency(total, cur)}
        </span>
      </div>
      {unpricedCount > 0 && (
        <IonText color="medium" className="shopping-basket-bar__pending">
          {unpricedCount} {unpricedCount === 1 ? 'item' : 'items'} not yet
          priced
        </IonText>
      )}
    </div>
  );
};

export default BasketTotalBar;
