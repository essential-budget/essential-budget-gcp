/**
 * List intelligence surfaces (shopping-list + recipes plan, section 7.2, Phase
 * 3). Two on-demand cards under a priced list:
 *   - Due to rebuy: replenish suggestions (tap to add).
 *   - Budget forecast: per-Item projected draw from the product->Item mapping
 *     ("this list pulls ~$80 from Groceries"), M7 / Step 4.
 *
 * Both are computed reads (no mutation, no store reconciliation). They refetch
 * when the list's item set changes.
 */

import React, { useEffect, useState } from 'react';
import { IonIcon, IonNote } from '@ionic/react';
import { walletOutline } from 'ionicons/icons';
import { NumberUtils } from '@my-eb-app/shared';
import type {
  ListBudgetForecast,
  ReplenishItem,
  ReplenishResult,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { shoppingListApiService } from '../services/ShoppingListApiService';
import ReplenishCard from './ReplenishCard';

interface Props {
  budgetId: string;
  listId: string;
  /** Changes when items are added/removed, so the insights refetch. */
  itemSignature: string;
  onAddReplenish: (item: ReplenishItem) => void;
}

const ListInsights: React.FC<Props> = ({
  budgetId,
  listId,
  itemSignature,
  onAddReplenish,
}) => {
  const [replenish, setReplenish] = useState<ReplenishResult | null>(null);
  const [forecast, setForecast] = useState<ListBudgetForecast | null>(null);

  useEffect(() => {
    let cancelled = false;
    const svc = shoppingListApiService;
    void Promise.allSettled([
      svc.getReplenish(budgetId, listId),
      svc.getListBudgetForecast(budgetId, listId),
    ]).then(([r, f]) => {
      if (cancelled) return;
      setReplenish(r.status === 'fulfilled' ? r.value : null);
      setForecast(f.status === 'fulfilled' ? f.value : null);
    });
    return () => {
      cancelled = true;
    };
    // itemSignature changes when items are added/removed.
  }, [budgetId, listId, itemSignature]);

  const money = (cents: number, cur: string) =>
    NumberUtils.formatCurrency(cents, cur);

  // Both cards self-gate, so without this the wrapper's padding and gap leave a
  // band of empty space between the trip plan and the first aisle.
  const hasReplenish =
    replenish?.state === 'ready' && replenish.items.length > 0;
  const hasForecast = forecast?.state === 'ready';
  if (!hasReplenish && !hasForecast) return null;

  return (
    <div className="shopping-insights">
      {replenish && <ReplenishCard result={replenish} onAdd={onAddReplenish} />}

      {/* Budget forecast: per-Flow projected draw from the product->Flow
          mapping (M7). Shown once at least one product maps to a budget Flow and
          has a price. */}
      {forecast && forecast.state === 'ready' && (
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
      )}
    </div>
  );
};

export default ListInsights;
