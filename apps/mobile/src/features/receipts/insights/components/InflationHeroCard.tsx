/**
 * Your Grocery Inflation hero (Plan 2 section 3.1, card 1). One large number
 * that counts up, a draw-on sparkline of the personal price index, and an
 * honest baseline label. Sparse/empty states are designed, not apologized for.
 */

import React from 'react';
import type { InflationInsight } from '@my-eb-app/shared/schemas/budget-tracker';
import Sparkline from './Sparkline';
import CountUp from './CountUp';
import { fmtPct, pctDirection } from './InsightCardShell';

const InflationHeroCard: React.FC<{ inflation: InflationInsight }> = ({
  inflation,
}) => {
  const { state, headlinePct, series, baselineLabel, basis } = inflation;

  return (
    <section className="insight-hero" data-testid="insight-hero">
      <h2 className="insight-card__title">Your grocery inflation</h2>
      {state === 'ready' && headlinePct !== null ? (
        <>
          <div
            className={`insight-hero__number ${pctDirection(headlinePct)}`}
            data-testid="insight-hero-number"
          >
            <CountUp value={headlinePct} format={fmtPct} />
          </div>
          {series.length > 1 && (
            <div className="insight-hero__spark">
              <Sparkline
                values={series.map((s) => s.value)}
                width={240}
                height={56}
                ariaLabel="Your grocery price index over time"
              />
            </div>
          )}
          <p className="insight-hero__sub">{baselineLabel}</p>
          {basis.hint && <p className="insight-hero__hint">{basis.hint}</p>}
        </>
      ) : state === 'sparse' ? (
        <p className="insight-hero__empty" data-testid="insight-hero-sparse">
          Keep scanning and your personal grocery inflation appears here.
          {basis.hint ? ` ${basis.hint}` : ''}
        </p>
      ) : (
        <p className="insight-hero__empty" data-testid="insight-hero-empty">
          Scan grocery receipts to see how much more you are paying for the
          things you actually buy, item by item.
        </p>
      )}
    </section>
  );
};

export default InflationHeroCard;
