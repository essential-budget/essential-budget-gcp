/**
 * List intelligence surfaces (shopping-list + recipes plan, section 7.2, Phase
 * 3; cold-start doc section 5). Three on-demand cards under a priced list:
 *   - Where to buy: cheapest single store + per-item split (opens the sheet).
 *     Locked-but-previewed until there are enough scans to compare (cold-start).
 *   - Due to rebuy: replenish suggestions (tap to add).
 *   - Budget forecast: per-Item projected draw from the product->Item mapping
 *     ("this list pulls ~$80 from Groceries"), M7 / Step 4.
 *
 * All three are computed reads (no mutation, no store reconciliation). They
 * refetch when the list's item set changes.
 */

import React, { useEffect, useState } from 'react';
import { IonButton, IonIcon, IonNote } from '@ionic/react';
import {
  lockClosedOutline,
  pricetagsOutline,
  walletOutline,
} from 'ionicons/icons';
import { NumberUtils } from '@my-eb-app/shared';
import type {
  ListBudgetForecast,
  ListStoreComparison,
  ReplenishItem,
  ReplenishResult,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { shoppingListApiService } from '../services/ShoppingListApiService';
import ReplenishCard from './ReplenishCard';
import CheapestStoreSheet from './CheapestStoreSheet';

interface Props {
  budgetId: string;
  listId: string;
  /** Changes when items are added/removed, so the insights refetch. */
  itemSignature: string;
  onAddReplenish: (item: ReplenishItem) => void;
  onScan: () => void;
}

const ListInsights: React.FC<Props> = ({
  budgetId,
  listId,
  itemSignature,
  onAddReplenish,
  onScan,
}) => {
  const [store, setStore] = useState<ListStoreComparison | null>(null);
  const [replenish, setReplenish] = useState<ReplenishResult | null>(null);
  const [forecast, setForecast] = useState<ListBudgetForecast | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const svc = shoppingListApiService;
    void Promise.allSettled([
      svc.getStoreComparison(budgetId, listId),
      svc.getReplenish(budgetId, listId),
      svc.getListBudgetForecast(budgetId, listId),
    ]).then(([s, r, f]) => {
      if (cancelled) return;
      setStore(s.status === 'fulfilled' ? s.value : null);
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

  return (
    <div className="shopping-insights">
      {/* Where to buy: ready -> summary + sheet; sparse -> cold-start locked. */}
      {store && store.state === 'ready' && store.cheapestStore ? (
        <div className="shopping-insight-card">
          <div className="shopping-insight-card__head">
            <IonIcon icon={pricetagsOutline} aria-hidden="true" />
            <span>Where to buy</span>
          </div>
          <p className="shopping-insight-card__line">
            Cheapest one stop: <strong>{store.cheapestStore}</strong>,{' '}
            {money(store.cheapestStoreTotal, store.cur)}
            {store.savedBySplitting > 0 && (
              <>
                {' '}
                · save {money(store.savedBySplitting, store.cur)} by splitting
              </>
            )}
          </p>
          <IonButton
            fill="clear"
            size="small"
            onClick={() => setSheetOpen(true)}
          >
            See where to buy each item
          </IonButton>
        </div>
      ) : store ? (
        <div className="shopping-insight-card shopping-insight-card--locked">
          <div className="shopping-insight-card__head">
            <IonIcon icon={lockClosedOutline} aria-hidden="true" />
            <span>Where to buy</span>
          </div>
          <div className="shopping-insight-card__preview" aria-hidden="true">
            <span />
            <span />
          </div>
          <IonNote>
            Scan a few receipts to unlock where this basket is cheapest.
          </IonNote>
          <IonButton fill="clear" size="small" onClick={onScan}>
            Scan a receipt
          </IonButton>
        </div>
      ) : null}

      {replenish && <ReplenishCard result={replenish} onAdd={onAddReplenish} />}

      {/* Budget forecast: per-Item projected draw from the product->Item
          mapping (M7). Shown once at least one product maps to a budget Item and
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
            {forecast.items.map((it) => (
              <li key={it.itemId}>
                <span>{it.nm}</span>
                <span>
                  {money(it.draw, forecast.cur)}
                  {!it.trk && (
                    <IonNote className="shopping-insight-card__info">
                      {' '}
                      (info only)
                    </IonNote>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {forecast.unmappedCount > 0 && (
            <IonNote>
              {forecast.unmappedCount}{' '}
              {forecast.unmappedCount === 1 ? 'product is' : 'products are'} not
              mapped to a budget item yet.
            </IonNote>
          )}
        </div>
      )}

      {store && store.state === 'ready' && (
        <CheapestStoreSheet
          isOpen={sheetOpen}
          onClose={() => setSheetOpen(false)}
          comparison={store}
        />
      )}
    </div>
  );
};

export default ListInsights;
