/**
 * Year / Month in Receipts deck (Plan 2, Phase 2.0c). A swipeable set of recap
 * cards in a StandardModalLayout, with a share-as-image action through the
 * native share sheet. Swiping is CSS scroll-snap (no carousel dependency); each
 * slide answers in its first line and the big numbers count up.
 *
 * Free for everyone now (Plan 2 decision 10): recaps are the shareable, viral
 * acquisition artifact, so every viewer gets the full deck (counters, top
 * products, savings, inflation or movers, delights) and the Share button - no
 * locked slide, no paywall. Sparse months degrade to a "scan more" nudge
 * instead of thin stats; an empty period says so plainly.
 */

import React, { useRef, useState } from 'react';
import { IonNote, IonSpinner } from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type {
  ReceiptRecap,
  RecapPeriod,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useReceiptRecap } from './useReceiptRecap';
import { recapPeriodLabel, recapTitle } from './recapPeriods';
import { renderRecapImage } from './recapImage';
import { shareRecapImage } from './shareRecap';
import { InsightsTelemetry } from './insightsTelemetry';
import CountUp from './components/CountUp';
import { money, fmtPct } from './components/InsightCardShell';

interface RecapDeckModalProps {
  budgetId: string;
  period: RecapPeriod;
  periodKey: string; // '2025' (year) or '2025-05' (month)
  currency: string;
  isOpen: boolean;
  onClose: () => void;
}

const Slide: React.FC<{ children: React.ReactNode; testId?: string }> = ({
  children,
  testId,
}) => (
  <div className="recap-slide" data-testid={testId}>
    <div className="recap-slide__inner">{children}</div>
  </div>
);

/** Short, honest share caption built from the counters (no em dashes). */
function shareCaption(recap: ReceiptRecap, label: string, cur: string): string {
  const parts = [`My ${label} in Receipts.`];
  parts.push(`${recap.receiptsScanned} receipts scanned.`);
  if (recap.savings && recap.savings.total > 0) {
    parts.push(`${money(recap.savings.total, cur)} saved.`);
  }
  parts.push('Tracked with Essential Budget.');
  return parts.join(' ');
}

const RecapDeckModal: React.FC<RecapDeckModalProps> = ({
  budgetId,
  period,
  periodKey,
  currency,
  isOpen,
  onClose,
}) => {
  const { data, isLoading, error } = useReceiptRecap(
    budgetId,
    period,
    periodKey,
    isOpen,
  );
  const [active, setActive] = useState(0);
  const [isSharing, setIsSharing] = useState(false);
  const viewedRef = useRef(false);
  const { present } = useAppToast();

  React.useEffect(() => {
    if (!isOpen) {
      viewedRef.current = false;
      setActive(0);
      return;
    }
    if (data && !viewedRef.current) {
      viewedRef.current = true;
      InsightsTelemetry.recapOpen(period, data.tier);
    }
  }, [isOpen, data, period]);

  const cur = data?.cur ?? currency;
  const label = recapPeriodLabel(period, periodKey);

  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.clientWidth > 0) {
      setActive(Math.round(el.scrollLeft / el.clientWidth));
    }
  };

  const handleShare = async () => {
    if (!data) return;
    setIsSharing(true);
    try {
      const blob = await renderRecapImage(data, {
        title: recapTitle(period, periodKey),
        money: (c) => money(c, cur),
      });
      const outcome = await shareRecapImage(blob, {
        fileName: `essential-budget-${periodKey}-in-receipts.png`,
        title: recapTitle(period, periodKey),
        text: shareCaption(data, label, cur),
      });
      InsightsTelemetry.recapShare(period, outcome);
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
      InsightsTelemetry.recapShare(period, 'error');
      present({
        message: 'We could not create the recap image.',
        duration: 2500,
        color: 'danger',
      });
    } finally {
      setIsSharing(false);
    }
  };

  const buildSlides = (recap: ReceiptRecap): React.ReactNode[] => {
    const slides: React.ReactNode[] = [];

    // Cover.
    slides.push(
      <Slide key="cover" testId="recap-slide-cover">
        <p className="recap-slide__kicker">Essential Budget</p>
        <h2 className="recap-slide__title">{recapTitle(period, periodKey)}</h2>
        <div className="recap-slide__hero">
          <CountUp
            value={recap.receiptsScanned}
            format={(n) => String(Math.round(n))}
          />
        </div>
        <p className="recap-slide__sub">receipts scanned</p>
      </Slide>,
    );

    // Counters (the free teaser too).
    slides.push(
      <Slide key="counters" testId="recap-slide-counters">
        <h3 className="recap-slide__head">{label} by the numbers</h3>
        <div className="recap-grid">
          <div className="recap-stat">
            <span className="recap-stat__value">
              <CountUp
                value={recap.totalSpend}
                format={(n) => money(Math.round(n), cur)}
              />
            </span>
            <span className="recap-stat__label">tracked spend</span>
          </div>
          <div className="recap-stat">
            <span className="recap-stat__value">
              <CountUp
                value={recap.itemsBought}
                format={(n) => String(Math.round(n))}
              />
            </span>
            <span className="recap-stat__label">items bought</span>
          </div>
          <div className="recap-stat">
            <span className="recap-stat__value">
              <CountUp
                value={recap.storesVisited}
                format={(n) => String(Math.round(n))}
              />
            </span>
            <span className="recap-stat__label">stores visited</span>
          </div>
          <div className="recap-stat">
            <span className="recap-stat__value">
              <CountUp
                value={recap.receiptsScanned}
                format={(n) => String(Math.round(n))}
              />
            </span>
            <span className="recap-stat__label">receipts scanned</span>
          </div>
        </div>
      </Slide>,
    );

    // Sparse: a designed scan-more nudge, not thin stats.
    if (recap.state === 'sparse') {
      slides.push(
        <Slide key="nudge" testId="recap-slide-nudge">
          <h3 className="recap-slide__head">Just getting started</h3>
          <p className="recap-slide__sub">
            Scan a few more receipts to unlock a full {label} recap with your
            top products, savings, and price movers.
          </p>
        </Slide>,
      );
      return slides;
    }

    // Ready: the rich slides.
    if (recap.topProducts && recap.topProducts.length > 0) {
      slides.push(
        <Slide key="top" testId="recap-slide-top">
          <h3 className="recap-slide__head">Your top products</h3>
          <ul className="recap-list">
            {recap.topProducts.map((p, i) => (
              <li key={p.prod} className="recap-list__row">
                <span className="recap-list__rank">{i + 1}</span>
                <span className="recap-list__name">{p.name}</span>
                <span className="recap-list__value">{money(p.total, cur)}</span>
              </li>
            ))}
          </ul>
        </Slide>,
      );
    }

    slides.push(
      <Slide key="stats" testId="recap-slide-stats">
        {recap.savings && recap.savings.total > 0 && (
          <div className="recap-bigstat">
            <span className="recap-bigstat__value recap-bigstat__value--good">
              {money(recap.savings.total, cur)}
            </span>
            <span className="recap-stat__label">
              saved buying below your usual price
            </span>
          </div>
        )}
        {period === 'year' && recap.inflationPct !== null && (
          <div className="recap-bigstat">
            <span className="recap-bigstat__value">
              {fmtPct(recap.inflationPct)}
            </span>
            <span className="recap-stat__label">
              your grocery prices vs your earliest
            </span>
          </div>
        )}
        {period === 'month' && recap.movers && recap.movers.length > 0 && (
          <>
            <h3 className="recap-slide__head">Price movers</h3>
            <ul className="recap-list">
              {recap.movers.map((m) => (
                <li key={m.prod} className="recap-list__row">
                  <span className="recap-list__name">{m.name}</span>
                  <span
                    className={`recap-list__value ${m.pct > 0 ? 'is-up' : 'is-down'}`}
                  >
                    {fmtPct(m.pct)}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </Slide>,
    );

    if (recap.delights && recap.delights.length > 0) {
      slides.push(
        <Slide key="delights" testId="recap-slide-delights">
          <h3 className="recap-slide__head">A few highlights</h3>
          <ul className="recap-delights">
            {recap.delights.map((d, i) => (
              <li key={`${d.kind}-${i}`} className="recap-delights__item">
                {d.kind === 'most-bought' &&
                  `You bought ${d.name} ${d.value} times`}
                {d.kind === 'biggest-haul' &&
                  `Your biggest haul was ${money(d.value, cur)}`}
                {d.kind === 'busiest-month' &&
                  `${d.name} was your busiest month (${d.value} receipts)`}
                {d.kind === 'stores-visited' &&
                  `You shopped at ${d.value} different stores`}
              </li>
            ))}
          </ul>
        </Slide>,
      );
    }

    return slides;
  };

  const slides = data && data.state !== 'empty' ? buildSlides(data) : [];

  const footer =
    data && data.state !== 'empty' ? (
      <button
        type="button"
        className="recap-deck__cta"
        data-testid="recap-share"
        disabled={isSharing}
        onClick={handleShare}
      >
        {isSharing ? 'Sharing...' : 'Share'}
      </button>
    ) : undefined;

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title={`${label} in Receipts`}
      hideSave
      footer={footer}
    >
      <div className="recap-deck" data-testid="recap-deck">
        {isLoading && (
          <div className="recap-deck__loading" data-testid="recap-loading">
            <IonSpinner />
          </div>
        )}
        {!isLoading && error && (
          <IonNote className="insight-card__sparse" data-testid="recap-error">
            We could not load your recap right now. Please try again in a
            moment.
          </IonNote>
        )}
        {!isLoading && !error && data && data.state === 'empty' && (
          <IonNote className="insight-card__sparse" data-testid="recap-empty">
            No receipts in {label} yet. Scan some to unlock this recap.
          </IonNote>
        )}
        {!isLoading && !error && slides.length > 0 && (
          <>
            <div className="recap-deck__track" onScroll={onScroll}>
              {slides}
            </div>
            <div className="recap-deck__dots" aria-hidden="true">
              {slides.map((_, i) => (
                <span
                  key={i}
                  className={`recap-deck__dot ${i === active ? 'is-active' : ''}`}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </StandardModalLayout>
  );
};

export default RecapDeckModal;
