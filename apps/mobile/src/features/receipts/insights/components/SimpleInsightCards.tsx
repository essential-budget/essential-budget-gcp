/**
 * The remaining premium insight cards (Plan 2 section 3.1, cards 3-6):
 * Shrinkflation, Store Showdown, Savings Found, and Top Products. Each is
 * presentational over its slice of the dashboard payload and routes drill-
 * throughs back up via `onOpenProduct`.
 */

import React from 'react';
import { IonNote } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { warningOutline } from 'ionicons/icons';
import type {
  ShrinkflationAlert,
  StoreShowdown,
  SavingsInsight,
  TopProduct,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { CardShell, money } from './InsightCardShell';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** 'YYYY-MM-DD' -> 'Apr 2026' without any timezone shift. */
function monthLabel(date: string): string {
  const [y, m] = date.split('-');
  const idx = Number(m) - 1;
  return idx >= 0 && idx < 12 ? `${MONTHS[idx]} ${y}` : y;
}

export const ShrinkflationCard: React.FC<{
  alerts: ShrinkflationAlert[];
  onOpenProduct: (prod: string) => void;
}> = ({ alerts, onOpenProduct }) => {
  if (alerts.length === 0) {
    return (
      <CardShell title="Shrinkflation alerts" testId="insight-shrinkflation">
        <IonNote className="insight-card__sparse">
          We watch your products&apos; package sizes. No shrinkflation spotted
          yet.
        </IonNote>
      </CardShell>
    );
  }
  return (
    <CardShell
      title="Shrinkflation alerts"
      question="Are your products quietly shrinking?"
      testId="insight-shrinkflation"
    >
      <ul className="insight-rows">
        {alerts.map((a) => (
          <li key={`${a.prod}-${a.store}`}>
            <button
              type="button"
              className="insight-row insight-row--block"
              onClick={() => onOpenProduct(a.prod)}
              data-testid={`shrinkflation-row-${a.prod}`}
            >
              <span className="insight-shrink__head">
                <Icon ionIcon={warningOutline} />
                <strong>{a.name}</strong>
              </span>
              <span className="insight-shrink__detail">
                {a.oldSize} {a.unit} down to {a.newSize} {a.unit} at {a.store}.
                Unit cost up {a.unitCostPct.toFixed(1)}% since{' '}
                {monthLabel(a.since)}.
              </span>
            </button>
          </li>
        ))}
      </ul>
    </CardShell>
  );
};

export const StoreShowdownCard: React.FC<{
  showdown: StoreShowdown;
  currency: string;
}> = ({ showdown, currency }) => {
  if (showdown.state !== 'ready') {
    return (
      <CardShell title="Store showdown" testId="insight-showdown">
        <IonNote className="insight-card__sparse">
          Shop a couple of stores for the same products and we will price your
          basket at each.
        </IonNote>
      </CardShell>
    );
  }
  const savesElsewhere =
    showdown.savedPerBasket > 0 &&
    showdown.cheapest !== null &&
    showdown.cheapest !== showdown.mostShopped;
  return (
    <CardShell
      title="Store showdown"
      question="Where is your basket cheapest?"
      testId="insight-showdown"
    >
      <p className="insight-showdown__basket">
        Your usual basket of {showdown.comparedCount} product
        {showdown.comparedCount === 1 ? '' : 's'}:
      </p>
      <ul className="insight-rows">
        {showdown.stores.map((s) => (
          <li key={s.store} className="insight-row insight-row--static">
            <span className="insight-row__name">{s.store}</span>
            <span className="insight-row__price">
              {money(s.total, currency)}
            </span>
          </li>
        ))}
      </ul>
      <p className="insight-showdown__verdict" data-testid="showdown-verdict">
        {savesElsewhere
          ? `${showdown.cheapest} saves you about ${money(showdown.savedPerBasket, currency)} per shop versus ${showdown.mostShopped}.`
          : 'You are already shopping the cheapest of your stores for this basket.'}
      </p>
    </CardShell>
  );
};

export const SavingsCard: React.FC<{
  savings: SavingsInsight;
  currency: string;
  onOpenProduct: (prod: string) => void;
}> = ({ savings, currency, onOpenProduct }) => {
  if (savings.total <= 0) {
    return (
      <CardShell title="Savings found" testId="insight-savings">
        <IonNote className="insight-card__sparse">
          Buy a product below your usual price and the savings add up here.
        </IonNote>
      </CardShell>
    );
  }
  return (
    <CardShell
      title="Savings found"
      question="How much has buying at the right time saved you?"
      testId="insight-savings"
    >
      <div className="insight-savings__total" data-testid="savings-total">
        {money(savings.total, currency)}
      </div>
      <p className="insight-savings__sub">
        across {savings.count} purchase{savings.count === 1 ? '' : 's'} below
        your usual price
      </p>
      <ul className="insight-rows">
        {savings.products.map((p) => (
          <li key={p.prod}>
            <button
              type="button"
              className="insight-row"
              onClick={() => onOpenProduct(p.prod)}
              data-testid={`savings-row-${p.prod}`}
            >
              <span className="insight-row__name">{p.name}</span>
              <span className="insight-row__price insight-row__price--good">
                {money(p.saved, currency)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </CardShell>
  );
};

export const TopProductsCard: React.FC<{
  products: TopProduct[];
  currency: string;
  onOpenProduct: (prod: string) => void;
}> = ({ products, currency, onOpenProduct }) => {
  if (products.length === 0) {
    return (
      <CardShell title="Top products" testId="insight-topproducts">
        <IonNote className="insight-card__sparse">
          Scan itemized receipts and your most-bought products show up here.
        </IonNote>
      </CardShell>
    );
  }
  return (
    <CardShell
      title="Top products"
      question="Where does your grocery money go?"
      testId="insight-topproducts"
    >
      <ul className="insight-rows">
        {products.map((p, i) => (
          <li key={p.prod}>
            <button
              type="button"
              className="insight-row"
              onClick={() => onOpenProduct(p.prod)}
              data-testid={`topproducts-row-${p.prod}`}
            >
              <span className="insight-row__rank">{i + 1}</span>
              <span className="insight-row__name">{p.name}</span>
              <span className="insight-row__sub">
                {p.count} purchase{p.count === 1 ? '' : 's'}
              </span>
              <span className="insight-row__price">
                {money(p.total, currency)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </CardShell>
  );
};
