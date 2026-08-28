/**
 * Recaps report (Year / Month in Receipts): ONE flexible report on the
 * standard ChartLayout, driven by the standard toolbar date-range control
 * (owner feedback 2026-07-24: no separate month/year modes; Monthly and
 * Yearly in the period dropdown plus the back/forward arrows, like every
 * other temporal report). The panel carries the period's counters and
 * Share; the chart region lays the recap out as cards. Numbers render
 * directly, never through a count-up animation, so the panel and the cover
 * always agree.
 *
 * Recaps stay free for everyone (decision 10) and honest: a sparse period
 * shows a scan-more nudge instead of thin numbers.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { IonButton, IonNote } from '@ionic/react';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import { useAppToast } from '@/core/hooks/useAppToast';
import type { PeriodType } from '@/features/budget-tracker/reports/components/charts/PeriodSelector';
import type {
  RecapPeriod,
  ReceiptRecap,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useReceiptRecap } from '../recap/useReceiptRecap';
import {
  monthKeyAtOffset,
  recapPeriodLabel,
  recapTitle,
  yearKeyAtOffset,
} from '../recap/recapPeriods';
import { resolveRangedPeriod } from './receiptRangedPeriod';
import { renderRecapImage } from '../recap/recapImage';
import { shareRecapImage } from '../recap/shareRecap';
import { ReportNote, ReportStat } from './ReportPrimitives';
import { formatMoney, formatMonthKey, formatPct } from './reportFormat';
import ChartLayout from '@/features/budget-tracker/reports/components/charts/ChartLayout';
import './receipt-reports.scss';

interface RecapReportProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
  /** 'monthly' or 'yearly' from the toolbar period dropdown. */
  selectedPeriod: PeriodType;
  /** Toolbar arrow offset: 0 = the current period, negative = the past. */
  periodOffset: number;
  onDateRangeChange?: (text: string) => void;
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
}

/** How far back the arrows go (matching the 5-year chart convention). */
const MAX_BACK_YEARS = 5;

/** Short, honest share caption built from the counters (no em dashes). */
function shareCaption(recap: ReceiptRecap, label: string, cur: string): string {
  const parts = [`My ${label} in Receipts.`];
  parts.push(`${recap.receiptsScanned} receipts scanned.`);
  if (recap.totalSpend > 0) {
    parts.push(`${formatMoney(recap.totalSpend, cur)} tracked.`);
  }
  parts.push('Tracked with Essential Budget.');
  return parts.join(' ');
}

const RecapReport: React.FC<RecapReportProps> = ({
  budgetId,
  currency,
  legendHeader,
  selectedPeriod,
  periodOffset,
  onDateRangeChange,
  onNavigationStateChange,
}) => {
  // A leftover Pay Period / Weekly offset is not in months. Resolve before
  // the first fetch so Recap never loads 10 months back, then the current month.
  const { period: rangedPeriod, offset: rangedOffset } = resolveRangedPeriod(
    'receipt-recap',
    selectedPeriod,
    periodOffset,
  );
  const period: RecapPeriod = rangedPeriod === 'yearly' ? 'year' : 'month';
  const periodKey = useMemo(
    () =>
      period === 'year'
        ? yearKeyAtOffset(new Date(), rangedOffset)
        : monthKeyAtOffset(new Date(), rangedOffset),
    [period, rangedOffset],
  );
  const { data, isLoading, error } = useReceiptRecap(
    budgetId,
    period,
    periodKey,
    true,
  );
  const [isSharing, setIsSharing] = useState(false);
  const { present } = useAppToast();

  const cur = data?.cur ?? currency;
  const label = recapPeriodLabel(period, periodKey);
  // The toolbar button gets the SHORT month form ("Aug 2026"), matching what
  // Price History and Spending publish into the same control (D-044); the
  // full name stays in prose (titles, notes, share captions).
  const toolbarLabel =
    period === 'year' ? periodKey : formatMonthKey(periodKey);

  useEffect(() => {
    onDateRangeChange?.(toolbarLabel);
  }, [toolbarLabel, onDateRangeChange]);

  useEffect(() => {
    const maxBack = period === 'year' ? MAX_BACK_YEARS : MAX_BACK_YEARS * 12;
    onNavigationStateChange?.(rangedOffset > -maxBack, rangedOffset < 0);
  }, [period, rangedOffset, onNavigationStateChange]);

  const handleShare = async () => {
    if (!data) return;
    setIsSharing(true);
    try {
      const blob = await renderRecapImage(data, {
        title: recapTitle(period, periodKey),
        money: (c) => formatMoney(c, cur),
      });
      const outcome = await shareRecapImage(blob, {
        fileName: `essential-budget-${periodKey}-in-receipts.png`,
        title: recapTitle(period, periodKey),
        text: shareCaption(data, label, cur),
      });
      if (outcome === 'saved') {
        present({ message: 'Recap image saved.', duration: 2000 });
      } else if (outcome === 'error') {
        present({
          message: 'We could not share your recap. Please try again.',
          duration: 2500,
          color: 'danger',
        });
      }
    } catch {
      present({
        message: 'We could not create the recap image.',
        duration: 2500,
        color: 'danger',
      });
    } finally {
      setIsSharing(false);
    }
  };

  const renderRecap = (dimensions: { width: number; height: number }) => {
    if (!data) return null;
    if (data.state === 'empty') {
      return (
        <ReportNote>
          <p className="rr-basis" data-testid="recap-empty">
            No receipts in {label} yet. Scan some to unlock this recap.
          </p>
        </ReportNote>
      );
    }
    return (
      <div
        className="rr-stores rr-stores--recap"
        style={{ height: dimensions.height }}
        data-testid="recap-report-body"
      >
        <div
          className="rr-recap-card rr-recap-card--cover"
          data-testid="recap-cover"
        >
          <span className="rr-recap-card__kicker">Essential Budget</span>
          <h3 className="rr-recap-card__title">
            {recapTitle(period, periodKey)}
          </h3>
          <span className="rr-recap-card__hero">{data.receiptsScanned}</span>
          <span className="rr-recap-card__sub">receipts scanned</span>
        </div>

        {data.state === 'sparse' && (
          <div className="rr-recap-card" data-testid="recap-sparse">
            <h4 className="rr-recap-card__head">Just getting started</h4>
            <p className="rr-basis">
              Scan a few more receipts to unlock a full {label} recap with your
              top products and price movers.
            </p>
          </div>
        )}

        {data.state === 'ready' &&
          data.topProducts &&
          data.topProducts.length > 0 && (
            <div className="rr-recap-card" data-testid="recap-top-products">
              <h4 className="rr-recap-card__head">Your top products</h4>
              <ul className="rr-rows">
                {data.topProducts.map((p, i) => (
                  <li key={p.prod} className="rr-row">
                    <span className="rr-recap-card__rank">{i + 1}</span>
                    <span className="rr-row__name">{p.name}</span>
                    <span className="rr-row__sub">
                      {p.count} purchase{p.count === 1 ? '' : 's'}
                    </span>
                    <span className="rr-row__value">
                      {formatMoney(p.total, cur)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

        {data.state === 'ready' &&
          (data.priceTrendPct !== null ||
            (data.movers && data.movers.length > 0)) && (
            <div className="rr-recap-card" data-testid="recap-movers">
              {data.priceTrendPct !== null && (
                <>
                  <span className="rr-recap-card__hero rr-recap-card__hero--stat">
                    {formatPct(data.priceTrendPct)}
                  </span>
                  <span className="rr-recap-card__sub">
                    your regular products vs your prior prices
                  </span>
                </>
              )}
              {data.movers && data.movers.length > 0 && (
                <>
                  <h4 className="rr-recap-card__head">Price movers</h4>
                  <ul className="rr-rows">
                    {data.movers.map((m) => (
                      <li key={m.prod} className="rr-row">
                        <span className="rr-row__name">{m.name}</span>
                        <span className="rr-row__sub">
                          {formatMoney(Math.round(m.current), cur)}
                          {m.displayUnit === 'package'
                            ? ''
                            : `/${m.displayUnit}`}
                        </span>
                        <span
                          className={`rr-row__pct ${
                            m.pct > 0 ? 'rr-row__pct--up' : 'rr-row__pct--down'
                          }`}
                        >
                          {formatPct(m.pct)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

        {data.state === 'ready' &&
          data.delights &&
          data.delights.length > 0 && (
            <div className="rr-recap-card" data-testid="recap-delights">
              <h4 className="rr-recap-card__head">A few highlights</h4>
              <ul className="rr-rows">
                {data.delights.map((d, i) => (
                  <li key={`${d.kind}-${i}`} className="rr-row">
                    <span className="rr-row__name">
                      {d.kind === 'most-bought' &&
                        `You bought ${d.name} ${d.value} times`}
                      {d.kind === 'biggest-haul' &&
                        `Your biggest haul was ${formatMoney(d.value, cur)}`}
                      {d.kind === 'busiest-month' &&
                        `${d.name} was your busiest month (${d.value} receipts)`}
                      {d.kind === 'stores-visited' &&
                        `You shopped at ${d.value} different stores`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
      </div>
    );
  };

  return (
    <ChartLayout
      legendHeader={legendHeader}
      isLoading={isLoading}
      isEmpty={false}
      chart={(dimensions) =>
        error ? (
          <div
            className="rr-stores rr-stores--recap"
            style={{ height: dimensions.height }}
          >
            <IonNote className="rr-basis" data-testid="recap-error">
              We could not load your recap right now. Please try again in a
              moment.
            </IonNote>
          </div>
        ) : isLoading ? (
          <DelayedSpinner inline />
        ) : (
          renderRecap(dimensions)
        )
      }
      legend={
        <div className="rr-panel" data-testid="recap-legend">
          {!isLoading && data && data.state !== 'empty' && (
            <div className="rr-stat-grid">
              <ReportStat
                label="Tracked spend"
                value={formatMoney(data.totalSpend, cur)}
              />
              <ReportStat
                label="Items bought"
                value={String(data.itemsBought)}
              />
              <ReportStat
                label="Stores visited"
                value={String(data.storesVisited)}
              />
              <ReportStat
                label="Receipts"
                value={String(data.receiptsScanned)}
              />
            </div>
          )}
          {!isLoading && data && data.state !== 'empty' && (
            <IonButton
              expand="block"
              data-testid="recap-share"
              disabled={isSharing}
              onClick={handleShare}
            >
              {isSharing ? 'Sharing...' : 'Share'}
            </IonButton>
          )}
          <p className="rr-basis">
            The date control above switches between Monthly and Yearly recaps
            and moves between periods. Recaps are shareable as an image drawn in
            your theme&apos;s colors; no receipt images or budget details leave
            the app.
          </p>
        </div>
      }
    />
  );
};

export default RecapReport;
