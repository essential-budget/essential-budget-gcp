/**
 * Insights dashboard (Plan 2, Phase 2.0b; re-gated Phase A / decision 10).
 * The "Insights" report under the Receipts group in the Reports report menu:
 * the user's own personal grocery analytics (inflation hero, price watch,
 * shrinkflation, store showdown, savings, top products, recaps). FREE for
 * everyone - no locked cards, no paywall here (the conversion surface moved to
 * the scan cap); `data.tier` is kept only for telemetry.
 *
 * The community "you vs your area" surface is no longer a segment here: it moved
 * to its own top-level reports under Receipts (Plan 2.5 correction), each a
 * ChartLayout chart with the sharing gate built in. Every card number here
 * drills into the product detail modal.
 */

import React, { useEffect, useRef, useState } from 'react';
import { IonNote } from '@ionic/react';
import { useReceiptInsights } from './useReceiptInsights';
import InflationHeroCard from './components/InflationHeroCard';
import PriceWatchCard from './components/PriceWatchCard';
import {
  ShrinkflationCard,
  StoreShowdownCard,
  SavingsCard,
  TopProductsCard,
} from './components/SimpleInsightCards';
import ProductDetailModal from './ProductDetailModal';
import MonthInReceiptsCard from './MonthInReceiptsCard';
import { InsightsTelemetry } from './insightsTelemetry';
import './insights.scss';

interface ReceiptInsightsDashboardProps {
  budgetId: string;
  currency: string;
  /** Title + info popover passed down from ChartsPage (report frame). */
  legendHeader?: React.ReactNode;
}

const SkeletonCard: React.FC = () => (
  <div className="insight-card insight-skeleton" aria-hidden="true">
    <div className="insight-skeleton__line insight-skeleton__line--title" />
    <div className="insight-skeleton__line" />
    <div className="insight-skeleton__line insight-skeleton__line--short" />
  </div>
);

const ReceiptInsightsDashboard: React.FC<ReceiptInsightsDashboardProps> = ({
  budgetId,
  currency,
  legendHeader,
}) => {
  const { data, isLoading, error } = useReceiptInsights(budgetId);
  const [openProduct, setOpenProduct] = useState<string | null>(null);
  const viewedRef = useRef(false);

  useEffect(() => {
    if (data && !viewedRef.current) {
      viewedRef.current = true;
      InsightsTelemetry.dashboardView(data.tier, data.hasReceipts);
    }
  }, [data]);

  const openProductDetail = (prod: string, source: string) => {
    InsightsTelemetry.productOpen(source);
    setOpenProduct(prod);
  };

  const cur = data?.cur ?? currency;

  return (
    <div className="receipt-insights" data-testid="receipt-insights">
      {legendHeader}

      {isLoading && (
        <div className="receipt-insights__cards" data-testid="insights-loading">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      )}

      {!isLoading && error && (
        <IonNote className="insight-card__sparse" data-testid="insights-error">
          We could not load your insights right now. Please try again in a
          moment.
        </IonNote>
      )}

      {!isLoading && !error && data && (
        <div className="receipt-insights__cards">
          {/* Personal analytics - free for everyone (decision 10). */}
          <InflationHeroCard inflation={data.inflation} />
          <PriceWatchCard
            items={data.priceWatch ?? []}
            currency={cur}
            onOpenProduct={(p) => openProductDetail(p, 'pricewatch')}
          />
          <ShrinkflationCard
            alerts={data.shrinkflation ?? []}
            onOpenProduct={(p) => openProductDetail(p, 'shrinkflation')}
          />
          {data.storeShowdown && (
            <StoreShowdownCard showdown={data.storeShowdown} currency={cur} />
          )}
          {data.savings && (
            <SavingsCard
              savings={data.savings}
              currency={cur}
              onOpenProduct={(p) => openProductDetail(p, 'savings')}
            />
          )}
          <TopProductsCard
            products={data.topProducts ?? []}
            currency={cur}
            onOpenProduct={(p) => openProductDetail(p, 'topproducts')}
          />

          {/* Recaps (Year + Month in Receipts): free + shareable for all. */}
          <MonthInReceiptsCard budgetId={budgetId} currency={cur} />
        </div>
      )}

      <ProductDetailModal
        budgetId={budgetId}
        product={openProduct}
        currency={cur}
        onClose={() => setOpenProduct(null)}
      />
    </div>
  );
};

export default ReceiptInsightsDashboard;
