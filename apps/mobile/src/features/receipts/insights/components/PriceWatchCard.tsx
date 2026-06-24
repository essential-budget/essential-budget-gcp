/**
 * Price Watch (Plan 2 section 3.1, card 2). The user's repeat products with a
 * current price, a percent move, and a sparkline; biggest mover first. Every
 * row drills into the product detail page (Plan 2 section 3.4: every number
 * opens its evidence).
 */

import React, { useState } from 'react';
import { IonNote } from '@ionic/react';
import type { PriceWatchItem } from '@my-eb-app/shared/schemas/budget-tracker';
import Sparkline from './Sparkline';
import { CardShell, fmtPct, pctDirection, money } from './InsightCardShell';

const PREVIEW_COUNT = 6;

interface PriceWatchCardProps {
  items: PriceWatchItem[];
  currency: string;
  onOpenProduct: (prod: string) => void;
}

const PriceWatchCard: React.FC<PriceWatchCardProps> = ({
  items,
  currency,
  onOpenProduct,
}) => {
  const [showAll, setShowAll] = useState(false);

  if (items.length === 0) {
    return (
      <CardShell title="Price watch" testId="insight-pricewatch">
        <IonNote className="insight-card__sparse">
          Scan the same products a few times and their price trends show up
          here.
        </IonNote>
      </CardShell>
    );
  }

  const shown = showAll ? items : items.slice(0, PREVIEW_COUNT);
  const action =
    items.length > PREVIEW_COUNT
      ? {
          label: showAll ? 'Show less' : `See all ${items.length}`,
          onClick: () => setShowAll((v) => !v),
        }
      : undefined;

  return (
    <CardShell
      title="Price watch"
      question="Which of your regulars cost more lately?"
      action={action}
      testId="insight-pricewatch"
    >
      <ul className="insight-rows">
        {shown.map((it) => (
          <li key={it.prod}>
            <button
              type="button"
              className="insight-row"
              onClick={() => onOpenProduct(it.prod)}
              data-testid={`pricewatch-row-${it.prod}`}
            >
              <span className="insight-row__name">
                {it.name}
                {it.unit ? ` (${it.unit})` : ''}
              </span>
              <span className="insight-row__spark">
                <Sparkline values={it.spark.map((p) => p.price)} />
              </span>
              <span className="insight-row__price">
                {money(it.current, currency)}
              </span>
              <span className={`insight-row__pct ${pctDirection(it.pct)}`}>
                {fmtPct(it.pct)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </CardShell>
  );
};

export default PriceWatchCard;
