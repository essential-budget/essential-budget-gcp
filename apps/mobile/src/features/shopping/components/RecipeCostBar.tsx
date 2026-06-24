/**
 * "Cost to make" bar for a recipe (shopping-list + recipes plan, sections 7.3,
 * 11). The recipe analog of `BasketTotalBar`, with the same honesty rules:
 *
 *   - nothing priced yet -> a "Scan a receipt to see what this costs to make"
 *     nudge with a scan affordance, never a fabricated $0.00 (cold-start doc
 *     section 2);
 *   - partially / fully priced -> the estimated total (and per-serving when the
 *     recipe has servings), with an honest "N not yet priced" count and, because
 *     cooking units coarsen across dimensions (D13), an "N approximate" note;
 *   - a recipe with no ingredients renders nothing (the page shows its own empty
 *     state).
 */

import React from 'react';
import { IonButton, IonText } from '@ionic/react';
import { NumberUtils } from '@my-eb-app/shared';
import type { RecipeCost } from '@my-eb-app/shared/schemas/budget-tracker';

interface RecipeCostBarProps {
  cost: RecipeCost;
  /** Whether the recipe has any ingredients at all. */
  hasIngredients: boolean;
  /** Opens the scan flow (the cold-start nudge). */
  onScan?: () => void;
}

const RecipeCostBar: React.FC<RecipeCostBarProps> = ({
  cost,
  hasIngredients,
  onScan,
}) => {
  if (!hasIngredients) return null;

  const { total, pricedCount, unpricedCount, approxCount, perServing, cur } =
    cost;

  // Nothing priced yet: a nudge, not a zero.
  if (pricedCount === 0) {
    return (
      <div className="shopping-basket-bar shopping-basket-bar--empty">
        <IonText color="medium" className="shopping-basket-bar__nudge">
          Scan a receipt to see what this costs to make.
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
        <span className="shopping-basket-bar__label">Cost to make</span>
        <span className="shopping-basket-bar__amount">
          {NumberUtils.formatCurrency(total, cur)}
        </span>
      </div>
      {perServing !== undefined && (
        <IonText color="medium" className="shopping-basket-bar__pending">
          {NumberUtils.formatCurrency(perServing, cur)} per serving
        </IonText>
      )}
      {(unpricedCount > 0 || approxCount > 0) && (
        <IonText color="medium" className="shopping-basket-bar__pending">
          {[
            unpricedCount > 0 ? `${unpricedCount} not yet priced` : null,
            approxCount > 0 ? `${approxCount} approximate` : null,
          ]
            .filter(Boolean)
            .join(', ')}
        </IonText>
      )}
    </div>
  );
};

export default RecipeCostBar;
