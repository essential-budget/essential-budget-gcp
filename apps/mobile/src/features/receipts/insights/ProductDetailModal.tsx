/**
 * Product detail (Plan 2 section 3.2): per-product price over time with
 * purchase dots, per-store averages, best-price memory, and the size history
 * that powers the shrinkflation timeline. Opened from any insight card so a
 * headline number drills into its evidence.
 *
 * The chart is a fixed-viewBox D3 line+dots that scales to the modal width via
 * CSS (no ResizeObserver needed); it draws once on first paint
 * (`hasAnimatedRef` + `requestAnimationFrame`) per the repo D3 rules, and a
 * separate effect updates the selected-dot highlight without re-rendering.
 */

import React, { useEffect, useRef, useState } from 'react';
import { IonNote, IonSpinner } from '@ionic/react';
import { select, type Selection } from 'd3-selection';
import { scaleLinear } from 'd3-scale';
import { line, curveMonotoneX } from 'd3-shape';
import 'd3-transition';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import type {
  ReceiptProductDetail,
  CommunityProductCheck,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import ReceiptReviewModal from '../components/ReceiptReviewModal';
import { money } from './components/InsightCardShell';
import { levelLabel } from './communityLabels';

const VB = { w: 320, h: 170 };
const M = { top: 14, right: 14, bottom: 24, left: 46 };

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

function shortDate(iso: string): string {
  const [, m, d] = iso.split('-');
  const idx = Number(m) - 1;
  return idx >= 0 && idx < 12 ? `${MONTHS[idx]} ${Number(d)}` : iso;
}

const PriceChart: React.FC<{
  detail: ReceiptProductDetail;
  selected: number | null;
  onSelect: (i: number) => void;
}> = ({ detail, selected, onSelect }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const hasAnimatedRef = useRef(false);
  const points = detail.points;

  // Opening a second product in the same mounted modal swaps `detail` without
  // remounting, so the draw-in animation must re-arm per product. Reset on the
  // product identity only (not on unrelated re-renders) so each product animates
  // exactly once.
  useEffect(() => {
    hasAnimatedRef.current = false;
  }, [detail.prod]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || points.length === 0) return;
    const sel = select(svg);
    sel.selectAll('*').remove();

    const prices = points.map((p) => p.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const x =
      points.length === 1
        ? () => (M.left + (VB.w - M.right)) / 2
        : scaleLinear()
            .domain([0, points.length - 1])
            .range([M.left, VB.w - M.right]);
    const y = scaleLinear()
      .domain([min, max === min ? min + 1 : max])
      .nice()
      .range([VB.h - M.bottom, M.top]);

    // y gridlines + labels (min and max)
    for (const v of [min, max]) {
      sel
        .append('text')
        .attr('x', M.left - 6)
        .attr('y', y(v) + 3)
        .attr('text-anchor', 'end')
        .attr('class', 'insight-chart__axis')
        .text(money(v, detail.cur));
    }
    // x labels: first and last purchase date
    sel
      .append('text')
      .attr('x', M.left)
      .attr('y', VB.h - 6)
      .attr('class', 'insight-chart__axis')
      .text(shortDate(points[0].date));
    if (points.length > 1) {
      sel
        .append('text')
        .attr('x', VB.w - M.right)
        .attr('y', VB.h - 6)
        .attr('text-anchor', 'end')
        .attr('class', 'insight-chart__axis')
        .text(shortDate(points[points.length - 1].date));
    }

    // Net price trend over the window drives the chart color, mirroring the
    // Sparkline (up = more expensive = danger, down = cheaper = success), so the
    // detail chart matches the card and the percent that opened it instead of a
    // separate off-brand blue.
    const rising = prices[prices.length - 1] >= prices[0];
    const trendColor = rising
      ? 'var(--ion-color-danger)'
      : 'var(--ion-color-success)';

    let path: Selection<SVGPathElement, unknown, null, undefined> | null = null;
    if (points.length > 1) {
      const gen = line<number>()
        .x((_, i) => (x as (i: number) => number)(i))
        .y((d) => y(d))
        .curve(curveMonotoneX);
      path = sel
        .append('path')
        .attr('d', gen(prices) ?? '')
        .attr('fill', 'none')
        .attr('stroke', trendColor)
        .attr('stroke-width', 2);
    }

    sel
      .selectAll('circle')
      .data(points)
      .enter()
      .append('circle')
      .attr('cx', (_, i) => (x as (i: number) => number)(i))
      .attr('cy', (d) => y(d.price))
      .attr('r', 4)
      .attr('class', 'insight-chart__dot')
      // Inline fill beats the class rule and tracks the line's trend color.
      .style('fill', trendColor)
      .style('cursor', 'pointer')
      .on('click', (_event, d) => onSelect(points.indexOf(d)));

    if (!hasAnimatedRef.current && path) {
      const len = (path.node() as SVGPathElement).getTotalLength();
      path
        .attr('stroke-dasharray', `${len} ${len}`)
        .attr('stroke-dashoffset', len);
      requestAnimationFrame(() => {
        path!.transition().duration(700).attr('stroke-dashoffset', 0);
      });
      hasAnimatedRef.current = true;
    }
  }, [points, detail.cur, onSelect]);

  // Highlight the selected dot without re-rendering the chart.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    select(svg)
      .selectAll<SVGCircleElement, unknown>('circle')
      .attr('r', (_d, i) => (i === selected ? 6 : 4))
      .classed('insight-chart__dot--active', (_d, i) => i === selected);
  }, [selected, points]);

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${VB.w} ${VB.h}`}
      className="insight-chart"
      role="img"
      aria-label={`Price history for ${detail.name}`}
    />
  );
};

interface ProductDetailModalProps {
  budgetId: string;
  product: string | null;
  currency: string;
  onClose: () => void;
}

const ProductDetailModal: React.FC<ProductDetailModalProps> = ({
  budgetId,
  product,
  currency,
  onClose,
}) => {
  const [detail, setDetail] = useState<ReceiptProductDetail | null>(null);
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>(
    'loading',
  );
  const [selected, setSelected] = useState<number | null>(null);
  const [viewReceiptId, setViewReceiptId] = useState<string | null>(null);
  const [community, setCommunity] = useState<CommunityProductCheck | null>(
    null,
  );

  useEffect(() => {
    // Reset selection + any stacked receipt modal whenever the product changes
    // (including to null when the modal closes), so reopening starts clean.
    setSelected(null);
    setViewReceiptId(null);
    setCommunity(null);
    if (!product) return;
    let cancelled = false;
    setStatus('loading');
    setDetail(null);
    receiptApiService
      .getProductDetail(budgetId, product)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });
    // Community Price Check (Plan 2.5): best-effort, non-blocking. The backend
    // returns eligible:false (no pooled data) for a non-contributing viewer, so
    // the block simply does not render then.
    receiptApiService
      .getCommunityProductCheck(budgetId, product)
      .then((c) => {
        if (!cancelled) setCommunity(c);
      })
      .catch(() => {
        if (!cancelled) setCommunity(null);
      });
    return () => {
      cancelled = true;
    };
  }, [budgetId, product]);

  const cur = detail?.cur ?? currency;
  const point = selected !== null ? detail?.points[selected] : undefined;

  return (
    <>
      <StandardModalLayout
        isOpen={product !== null}
        onClose={onClose}
        title={detail?.name ?? 'Product'}
        hideSave
      >
        <div className="insight-detail" data-testid="insight-product-detail">
          {status === 'loading' && (
            <div className="insight-detail__loading">
              <IonSpinner />
            </div>
          )}
          {status === 'error' && (
            <IonNote className="insight-card__sparse">
              We could not load this product right now. Please try again.
            </IonNote>
          )}
          {status === 'ready' && detail && (
            <>
              <div className="insight-detail__memory">
                <span>
                  <strong>{money(detail.latest, cur)}</strong> latest
                </span>
                <span>
                  best {money(detail.best, cur)} at {detail.bestStore},{' '}
                  {shortDate(detail.bestDate)}
                </span>
              </div>

              <PriceChart
                detail={detail}
                selected={selected}
                onSelect={setSelected}
              />
              {point ? (
                <p
                  className="insight-detail__caption"
                  data-testid="detail-caption"
                >
                  {shortDate(point.date)} at {point.store}:{' '}
                  {money(point.price, cur)}
                  {'  '}
                  <button
                    type="button"
                    className="insight-detail__view"
                    data-testid="detail-view-receipt"
                    onClick={() => setViewReceiptId(point.rcptId)}
                  >
                    View receipt
                  </button>
                </p>
              ) : (
                <p
                  className="insight-detail__caption"
                  data-testid="detail-caption"
                >
                  Tap a point to see that purchase.
                </p>
              )}

              <h3 className="insight-detail__head">Your stores</h3>
              <ul className="insight-rows">
                {detail.stores.map((s) => (
                  <li key={s.store} className="insight-row insight-row--static">
                    <span className="insight-row__name">{s.store}</span>
                    <span className="insight-row__sub">
                      {s.count} purchase{s.count === 1 ? '' : 's'}
                    </span>
                    <span className="insight-row__price">
                      avg {money(s.avg, cur)}
                    </span>
                  </li>
                ))}
              </ul>

              {community?.eligible && community.cell && (
                <div
                  className="insight-detail__community"
                  data-testid="community-price-check"
                >
                  <h3 className="insight-detail__head">
                    Community (
                    {levelLabel(community.cell.level, community.area)})
                  </h3>
                  <div className="insight-detail__memory">
                    <span>
                      median{' '}
                      <strong>{money(community.cell.median, cur)}</strong>
                    </span>
                    {(() => {
                      // Guard the division: a published median of 0 (degenerate
                      // pooled data) would make the percent Infinity/NaN, so show
                      // no delta rather than a broken label.
                      if (!community.cell.median) return null;
                      const delta =
                        ((detail.latest - community.cell.median) /
                          community.cell.median) *
                        100;
                      const cheaper = delta < -0.5;
                      const pricier = delta > 0.5;
                      return (
                        <span
                          className={
                            cheaper
                              ? 'insight-detail__delta is-good'
                              : pricier
                                ? 'insight-detail__delta is-bad'
                                : 'insight-detail__delta'
                          }
                          data-testid="community-delta"
                        >
                          {cheaper
                            ? `You ${Math.abs(delta).toFixed(1)}% below`
                            : pricier
                              ? `You +${delta.toFixed(1)}%`
                              : 'About the same'}
                        </span>
                      );
                    })()}
                  </div>
                </div>
              )}

              {detail.sizes.length > 1 && (
                <>
                  <h3 className="insight-detail__head">Size history</h3>
                  <ul className="insight-rows">
                    {detail.sizes.map((s, i) => (
                      <li
                        key={`${s.date}-${i}`}
                        className="insight-row insight-row--static"
                      >
                        <span className="insight-row__name">
                          {s.qty} {s.unit}
                        </span>
                        <span className="insight-row__sub">
                          {shortDate(s.date)}
                        </span>
                        <span className="insight-row__price">
                          {money(s.unitPrice, cur)}/{s.unit}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </div>
      </StandardModalLayout>
      {viewReceiptId && (
        <ReceiptReviewModal
          isOpen
          onClose={() => setViewReceiptId(null)}
          budgetId={budgetId}
          receiptId={viewReceiptId}
        />
      )}
    </>
  );
};

export default ProductDetailModal;
