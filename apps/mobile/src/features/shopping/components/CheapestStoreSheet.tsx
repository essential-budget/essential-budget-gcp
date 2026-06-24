/**
 * "Where to buy this list" sheet (shopping-list + recipes plan, section 7.2,
 * Phase 3). Read-only: the cheapest single store for a one-stop shop, and the
 * per-item breakdown (buy each item where it is cheapest) with the optimized
 * split total. Grounded in the holder's own per-store receipt history.
 */

import React from 'react';
import {
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonNote,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { NumberUtils } from '@my-eb-app/shared';
import type { ListStoreComparison } from '@my-eb-app/shared/schemas/budget-tracker';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  comparison: ListStoreComparison;
}

const CheapestStoreSheet: React.FC<Props> = ({
  isOpen,
  onClose,
  comparison,
}) => {
  const money = (cents: number) =>
    NumberUtils.formatCurrency(cents, comparison.cur);

  return (
    <StandardModalLayout isOpen={isOpen} onClose={onClose} title="Where to buy">
      {comparison.cheapestStore && (
        <div className="shopping-store-sheet__headline">
          <p>
            One stop at <strong>{comparison.cheapestStore}</strong>:{' '}
            <strong>{money(comparison.cheapestStoreTotal)}</strong> for{' '}
            {comparison.cheapestStoreCoverage} of {comparison.basketCount}{' '}
            items.
          </p>
          <p>
            Buy each where it is cheapest:{' '}
            <strong>{money(comparison.splitTotal)}</strong>
            {comparison.savedBySplitting > 0 && (
              <> (save {money(comparison.savedBySplitting)} by splitting)</>
            )}
            .
          </p>
        </div>
      )}

      <IonList>
        <IonListHeader>
          <IonLabel>Cheapest store per item</IonLabel>
        </IonListHeader>
        {comparison.perItem.map((it) => (
          <IonItem key={it.prod} lines="none">
            <IonLabel>{it.name}</IonLabel>
            <div slot="end" className="shopping-store-sheet__cell">
              <span>{money(it.price)}</span>
              <IonNote>{it.store}</IonNote>
            </div>
          </IonItem>
        ))}
      </IonList>

      {comparison.stores.length > 1 && (
        <IonList>
          <IonListHeader>
            <IonLabel>Your stores, this basket</IonLabel>
          </IonListHeader>
          {comparison.stores.map((s) => (
            <IonItem key={s.store} lines="none">
              <IonLabel>{s.store}</IonLabel>
              <div slot="end" className="shopping-store-sheet__cell">
                <span>{money(s.total)}</span>
                <IonNote>
                  {s.coverage} of {comparison.basketCount}
                </IonNote>
              </div>
            </IonItem>
          ))}
        </IonList>
      )}
    </StandardModalLayout>
  );
};

export default CheapestStoreSheet;
