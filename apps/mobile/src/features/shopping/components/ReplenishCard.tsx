/**
 * Auto-replenish card (shopping-list + recipes plan, section 7.2, Phase 3).
 * Products the holder is due to rebuy, by their own purchase cadence. Each is a
 * tap-to-add chip - never auto-added (respects "don't assume list contents":
 * the suggestions come from what the user actually buys, and adding is their
 * choice). Hidden entirely when nothing is due (no nag).
 */

import React from 'react';
import { IonChip, IonIcon, IonLabel } from '@ionic/react';
import { addOutline, refreshOutline } from 'ionicons/icons';
import type {
  ReplenishItem,
  ReplenishResult,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface Props {
  result: ReplenishResult;
  onAdd: (item: ReplenishItem) => void;
}

const ReplenishCard: React.FC<Props> = ({ result, onAdd }) => {
  if (result.state !== 'ready' || result.items.length === 0) return null;

  return (
    <div className="shopping-insight-card shopping-replenish">
      <div className="shopping-insight-card__head">
        <IonIcon icon={refreshOutline} aria-hidden="true" />
        <span>Due to rebuy</span>
      </div>
      <div className="shopping-replenish__chips">
        {result.items.map((item) => (
          <IonChip
            key={item.prod}
            onClick={() => onAdd(item)}
            aria-label={`Add ${item.nm} to the list`}
          >
            <IonIcon icon={addOutline} aria-hidden="true" />
            <IonLabel>{item.nm}</IonLabel>
          </IonChip>
        ))}
      </div>
    </div>
  );
};

export default ReplenishCard;
