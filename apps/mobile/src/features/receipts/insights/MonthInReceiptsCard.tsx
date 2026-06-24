/**
 * Recaps entry on the Insights dashboard (Plan 2, Phase 2.0c; free for all in
 * Phase A / decision 10). A launcher card for the Month in Receipts recap (the
 * primary monthly habit + sharing surface) with a secondary Year in Receipts
 * link. The deck itself (counters, stats, share) lives in RecapDeckModal; this
 * card just opens it, so the dashboard pays no extra fetch until a recap opens.
 *
 * Recaps are the shareable, viral acquisition artifact, so they are free for
 * everyone (no locked preview, no paywall). The deck is kept mounted and
 * toggled (like ProductDetailModal) so its close animation plays.
 */

import React, { useState } from 'react';
import type { RecapPeriod } from '@my-eb-app/shared/schemas/budget-tracker';
import { CardShell } from './components/InsightCardShell';
import RecapDeckModal from './RecapDeckModal';
import {
  lastCompletedMonthKey,
  featuredYearKey,
  recapPeriodLabel,
} from './recapPeriods';

interface MonthInReceiptsCardProps {
  budgetId: string;
  currency: string;
}

const MonthInReceiptsCard: React.FC<MonthInReceiptsCardProps> = ({
  budgetId,
  currency,
}) => {
  const now = new Date();
  const monthKey = lastCompletedMonthKey(now);
  const yearKey = featuredYearKey(now);
  const monthLabel = recapPeriodLabel('month', monthKey);

  const [target, setTarget] = useState<{ period: RecapPeriod; key: string }>({
    period: 'month',
    key: monthKey,
  });
  const [open, setOpen] = useState(false);

  const openDeck = (period: RecapPeriod, key: string) => {
    setTarget({ period, key });
    setOpen(true);
  };

  return (
    <>
      <CardShell title={`${monthLabel} in Receipts`} testId="recap-card">
        <p className="insight-card__question">
          Your shareable grocery recap for the month.
        </p>
        <div className="recap-card__actions">
          <button
            type="button"
            className="recap-card__btn"
            data-testid="recap-open-month"
            onClick={() => openDeck('month', monthKey)}
          >
            View recap
          </button>
          <button
            type="button"
            className="recap-card__btn recap-card__btn--ghost"
            data-testid="recap-open-year"
            onClick={() => openDeck('year', yearKey)}
          >
            {yearKey} in Receipts
          </button>
        </div>
      </CardShell>

      <RecapDeckModal
        budgetId={budgetId}
        period={target.period}
        periodKey={target.key}
        currency={currency}
        isOpen={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
};

export default MonthInReceiptsCard;
