/**
 * List intelligence surface (shopping-list + recipes plan, section 7.2, Phase
 * 3): the Budget forecast card under a priced list, showing the per-Item
 * projected draw from the product->Item mapping ("this list pulls ~$80 from
 * Groceries"), M7 / Step 4. A computed read (no mutation, no store
 * reconciliation); refetches when the list's item set changes. The Due to
 * rebuy card that used to sit above it was removed 2026-08-06 (owner
 * decision: cadence guesses read poorly for seasonal one-offs, e.g. a July
 * 4th balloon suggested in August).
 */

import React, { useEffect, useState } from 'react';
import { IonIcon, IonNote } from '@ionic/react';
import { walletOutline } from 'ionicons/icons';
import { NumberUtils } from '@my-eb-app/shared';
import type { ListBudgetForecast } from '@my-eb-app/shared/schemas/budget-tracker';
import { shoppingListApiService } from '../services/ShoppingListApiService';

interface Props {
  budgetId: string;
  listId: string;
  /** Changes when items are added/removed, so the insights refetch. */
  itemSignature: string;
}

const ListInsights: React.FC<Props> = ({ budgetId, listId, itemSignature }) => {
  const [forecast, setForecast] = useState<ListBudgetForecast | null>(null);

  useEffect(() => {
    let cancelled = false;
    shoppingListApiService
      .getListBudgetForecast(budgetId, listId)
      .then((f) => {
        if (!cancelled) setForecast(f);
      })
      .catch(() => {
        if (!cancelled) setForecast(null);
      });
    return () => {
      cancelled = true;
    };
    // itemSignature changes when items are added/removed.
  }, [budgetId, listId, itemSignature]);

  const money = (cents: number, cur: string) =>
    NumberUtils.formatCurrency(cents, cur);

  // The card self-gates, so without this the wrapper's padding and gap leave a
  // band of empty space between the trip plan and the first aisle.
  if (forecast?.state !== 'ready') return null;

  return (
    <div className="shopping-insights">
      {/* Budget forecast: per-Flow projected draw from the product->Flow
          mapping (M7). Shown once at least one product maps to a budget Flow and
          has a price. */}
      <div className="shopping-insight-card">
        <div className="shopping-insight-card__head">
          <IonIcon icon={walletOutline} aria-hidden="true" />
          <span>Budget forecast</span>
        </div>
        <p className="shopping-insight-card__line">
          This list pulls about{' '}
          <strong>{money(forecast.total, forecast.cur)}</strong> from your
          budget
        </p>
        <ul className="shopping-insight-card__forecast">
          {forecast.flows.map((it) => (
            <li key={it.flowId}>
              <span>{it.nm}</span>
              <span>{money(it.draw, forecast.cur)}</span>
            </li>
          ))}
        </ul>
        {forecast.unmappedCount > 0 && (
          <IonNote>
            {forecast.unmappedCount}{' '}
            {forecast.unmappedCount === 1 ? 'product is' : 'products are'} not
            mapped to a budget flow yet.
          </IonNote>
        )}
      </div>
    </div>
  );
};

export default ListInsights;
