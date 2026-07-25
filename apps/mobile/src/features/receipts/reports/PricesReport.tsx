/**
 * Price History report (reports rebuild): the price you actually paid for a
 * product over time, on its dominant price basis (never mixed bases), with
 * per-store purchase dots on a REAL time axis, best-price memory, and the
 * anonymous area band (p25-p75 + median) when the viewer shares receipts.
 *
 * Honesty rules baked in: purchase dots are the data (no smoothing between
 * them; the connecting line is straight and recessive), trends only show
 * past the server's floors, and every rate carries its unit.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { scaleLinear, scaleTime } from 'd3-scale';
import { line as d3Line, area as d3Area, curveStepAfter } from 'd3-shape';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import ChartLayout from '@/features/budget-tracker/reports/components/charts/ChartLayout';
import D3Tooltip, {
  type TooltipPosition,
} from '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip';
import { useOpenReceiptDetail } from '../hooks/useOpenReceiptDetail';
import type {
  PricePoint,
  ReceiptPriceDetail,
  PriceProductSummary,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { normalizeReceiptUnit } from '@my-eb-app/shared';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { PeriodType } from '@/features/budget-tracker/reports/components/charts/PeriodSelector';
import { receiptApiService } from '../services/ReceiptApiService';
import {
  compactRangeLabel,
  priceWindow,
  type PriceZoom,
} from './reportPeriodWindow';
import { useReceiptReport, fetchPricesReport } from './useReceiptReport';
import { useThemeSeriesColors } from './useThemeSeriesColors';
import { BasisNote, starPath } from './ReportPrimitives';
import { formatRate, formatPct, formatDayKey } from './reportFormat';
import './receipt-reports.scss';

interface PricesReportProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
  /** Zoom window from the toolbar period dropdown (default: the year). */
  selectedPeriod?: PeriodType;
  /** Toolbar arrow offset: 0 = the window containing today. */
  periodOffset?: number;
  onDateRangeChange?: (text: string) => void;
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
}

/** Products listed before the "Show all" fold. */
const LIST_PREVIEW = 10;
/** Milliseconds from 'YYYY-MM-DD' at noon UTC (stable across zones). */
const dateMs = (d: string) => Date.parse(`${d}T12:00:00Z`);
/** Minimum package-size change (fraction) worth calling out. */
const SIZE_CHANGE_MIN = 0.03;

interface SizeChange {
  from: string;
  to: string;
  since: string; // 'YYYY-MM-DD' of the newer size
  shrank: boolean;
}

/**
 * The shrinkflation story: compare the earliest and latest printed sizes of
 * comparable units. Returns null when sizes are missing, units do not
 * compare, or the change is below the noise floor.
 */
function detectSizeChange(
  sizes: ReceiptPriceDetail['sizes'],
): SizeChange | null {
  if (sizes.length < 2) return null;
  const first = sizes[0];
  const last = sizes[sizes.length - 1];
  const firstUnit = normalizeReceiptUnit(first.unit);
  const lastUnit = normalizeReceiptUnit(last.unit);
  if (!firstUnit || !lastUnit || firstUnit.class !== lastUnit.class) {
    return null;
  }
  const firstCanonical = first.qty * firstUnit.canonicalPerPrinted;
  const lastCanonical = last.qty * lastUnit.canonicalPerPrinted;
  if (firstCanonical <= 0) return null;
  const change = (lastCanonical - firstCanonical) / firstCanonical;
  if (Math.abs(change) < SIZE_CHANGE_MIN) return null;
  return {
    from: `${first.qty} ${firstUnit.label}`,
    to: `${last.qty} ${lastUnit.label}`,
    since: last.date,
    shrank: change < 0,
  };
}

const PricesReport: React.FC<PricesReportProps> = ({
  budgetId,
  currency,
  legendHeader,
  selectedPeriod = 'yearly',
  periodOffset = 0,
  onDateRangeChange,
  onNavigationStateChange,
}) => {
  const { isMobile } = useApp();
  const { colors: seriesColors } = useThemeSeriesColors();
  const { fontSize } = useFontSize();
  const scaledFonts = useMemo(() => getScaledChartFonts(), [fontSize]);
  const { data, isLoading, error, reload } = useReceiptReport(
    budgetId,
    fetchPricesReport,
  );

  const [selectedProd, setSelectedProd] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [detail, setDetail] = useState<ReceiptPriceDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activePoint, setActivePoint] = useState<PricePoint | null>(null);
  const [tooltip, setTooltip] = useState<{
    visible: boolean;
    position: TooltipPosition;
    point: PricePoint | null;
  }>({ visible: false, position: { x: 0, y: 0 }, point: null });
  const detailReq = useRef(0);
  const openReceipt = useOpenReceiptDetail(budgetId, () => undefined);

  // Default selection: the largest-spend product.
  const products = data?.products ?? [];
  const effectiveProd =
    selectedProd && products.some((p) => p.prod === selectedProd)
      ? selectedProd
      : (products[0]?.prod ?? null);

  useEffect(() => {
    if (!effectiveProd) {
      setDetail(null);
      return;
    }
    const id = ++detailReq.current;
    setDetailLoading(true);
    setActivePoint(null);
    receiptApiService
      .getPriceDetail(budgetId, effectiveProd)
      .then((d) => {
        if (id !== detailReq.current) return;
        setDetail(d);
        setDetailLoading(false);
      })
      .catch(() => {
        if (id !== detailReq.current) return;
        setDetail(null);
        setDetailLoading(false);
      });
  }, [budgetId, effectiveProd, data]);

  const selectedSummary: PriceProductSummary | undefined = products.find(
    (p) => p.prod === effectiveProd,
  );

  // The calendar zoom window from the toolbar control. Panel stats (Latest,
  // Best, typical per store) stay ALL-TIME; only the chart zooms.
  const zoom: PriceZoom =
    selectedPeriod === 'weekly' ||
    selectedPeriod === 'monthly' ||
    selectedPeriod === 'quarterly'
      ? selectedPeriod
      : 'yearly';
  const window = useMemo(
    () => priceWindow(zoom, periodOffset, new Date()),
    [zoom, periodOffset],
  );

  useEffect(() => {
    // Narrow toolbars get two-digit years so the label fits its button.
    onDateRangeChange?.(
      isMobile ? compactRangeLabel(window.label) : window.label,
    );
  }, [window, isMobile, onDateRangeChange]);
  useEffect(() => {
    // Back is allowed while any receipt in the report predates the window.
    const first = data?.window.firstDate ?? null;
    onNavigationStateChange?.(
      first !== null && first < window.startKey,
      periodOffset < 0,
    );
  }, [data, window, periodOffset, onNavigationStateChange]);

  // Store -> palette color, in the detail's most-purchases-first order.
  const storeColor = useMemo(() => {
    const m = new Map<string, string>();
    (detail?.stores ?? []).forEach((s, i) => {
      m.set(s.store, seriesColors[i % seriesColors.length]);
    });
    return m;
  }, [detail, seriesColors]);

  const renderChart = (dimensions: { width: number; height: number }) => {
    if (!detail || detail.points.length === 0) return null;
    const margin = { top: 12, right: 12, bottom: 30, left: 56 };
    const innerW = Math.max(dimensions.width - margin.left - margin.right, 10);
    const innerH = Math.max(dimensions.height - margin.top - margin.bottom, 10);

    // Zoom: only the purchases and band weeks inside the calendar window.
    const points = detail.points.filter(
      (p) => p.date >= window.startKey && p.date < window.endKeyExclusive,
    );
    const allWeeks = detail.community?.weeks ?? [];
    const weeks = allWeeks.filter(
      (w) =>
        w.week < window.endKeyExclusive &&
        dateMs(w.week) + 7 * 86_400_000 > dateMs(window.startKey),
    );
    if (points.length === 0 && weeks.length === 0) {
      return (
        <div className="rr-stores" style={{ height: dimensions.height }}>
          <p className="rr-basis" data-testid="prices-window-empty">
            No purchases of {detail.name} in {window.label}. Use the arrows
            above to move to another period.
          </p>
        </div>
      );
    }
    const bandRates = weeks.flatMap((w) =>
      [w.median, w.p25 ?? w.median, w.p75 ?? w.median].filter(
        (v): v is number => v !== null,
      ),
    );
    const rates = [...points.map((p) => p.rate), ...bandRates];
    const minRate = Math.min(...rates);
    const maxRate = Math.max(...rates);
    const pad = Math.max((maxRate - minRate) * 0.15, maxRate * 0.05, 1);

    const x = scaleTime()
      .domain([
        new Date(dateMs(window.startKey)),
        new Date(dateMs(window.endKeyExclusive)),
      ])
      .range([0, innerW]);
    const y = scaleLinear()
      .domain([Math.max(minRate - pad, 0), maxRate + pad])
      .nice()
      .range([innerH, 0]);

    const ticksY = y.ticks(4);
    const ticksX = x.ticks(Math.max(3, Math.min(7, Math.floor(innerW / 90))));

    const lineGen = d3Line<PricePoint>()
      .x((p) => x(dateMs(p.date)))
      .y((p) => y(p.rate));

    const bandArea = d3Area<(typeof weeks)[number]>()
      .x((w) => x(dateMs(w.week)))
      .y0((w) => y(w.p25 ?? w.median))
      .y1((w) => y(w.p75 ?? w.median))
      .curve(curveStepAfter);
    const bandLine = d3Line<(typeof weeks)[number]>()
      .x((w) => x(dateMs(w.week)))
      .y((w) => y(w.median))
      .curve(curveStepAfter);

    // Best is ALL-TIME (it matches the panel's Best stat); the star only
    // draws when that purchase falls inside the visible window.
    let best: PricePoint = detail.points[0];
    for (const p of detail.points) if (p.rate < best.rate) best = p;

    return (
      <>
        <svg
          width={dimensions.width}
          height={dimensions.height}
          role="img"
          aria-label={`${detail.name} price over time`}
        >
          <g transform={`translate(${margin.left},${margin.top})`}>
            {ticksY.map((t) => (
              <g key={t} transform={`translate(0,${y(t)})`}>
                <line
                  x1={0}
                  x2={innerW}
                  stroke="var(--eb-theme-border)"
                  strokeOpacity={0.5}
                />
                <text
                  x={-8}
                  dy="0.32em"
                  textAnchor="end"
                  fontSize={scaledFonts.xAxisTick}
                  fill="var(--ion-color-medium)"
                >
                  {formatRate(t, currency, '').replace(/\/$/, '')}
                </text>
              </g>
            ))}
            {ticksX.map((t) => (
              <text
                key={t.getTime()}
                x={x(t)}
                y={innerH + 20}
                textAnchor="middle"
                fontSize={scaledFonts.xAxisTick}
                fill="var(--ion-color-medium)"
              >
                {formatDayKey(t.toISOString().slice(0, 10))}
              </text>
            ))}

            {/* Area band (p25-p75) + median: published weekly cells, stepped
                between weeks, never smoothed. */}
            {weeks.length > 0 && (
              <>
                <path
                  d={bandArea(weeks) ?? undefined}
                  fill="var(--ion-color-medium)"
                  opacity={0.12}
                  data-testid="price-community-band"
                />
                <path
                  d={bandLine(weeks) ?? undefined}
                  fill="none"
                  stroke="var(--ion-color-medium)"
                  strokeWidth={2}
                  strokeDasharray="5 4"
                />
              </>
            )}

            {/* Your purchases: a recessive straight line through the dots. */}
            <path
              d={lineGen(points) ?? undefined}
              fill="none"
              stroke="var(--ion-color-medium)"
              strokeOpacity={0.45}
              strokeWidth={2}
            />
            {points.map((p) => {
              const isBest = p === best;
              const isActive = activePoint === p;
              return (
                <g key={`${p.rcptId}-${p.date}-${p.rate}`}>
                  {/* Hit target bigger than the mark. */}
                  <circle
                    cx={x(dateMs(p.date))}
                    cy={y(p.rate)}
                    r={14}
                    fill="transparent"
                    style={{ cursor: 'pointer' }}
                    data-testid="price-point"
                    onMouseEnter={(event) => {
                      const svg = (event.currentTarget as SVGCircleElement)
                        .ownerSVGElement;
                      if (!svg) return;
                      const pt = svg.createSVGPoint();
                      pt.x = event.clientX;
                      pt.y = event.clientY;
                      const local = pt.matrixTransform(
                        svg.getScreenCTM()?.inverse(),
                      );
                      setTooltip({
                        visible: true,
                        position: { x: local.x, y: local.y },
                        point: p,
                      });
                    }}
                    onMouseLeave={() =>
                      setTooltip({
                        visible: false,
                        position: { x: 0, y: 0 },
                        point: null,
                      })
                    }
                    onClick={() => setActivePoint(isActive ? null : p)}
                  />
                  {isBest ? (
                    // Best price: a star in the store's own color (shape
                    // carries "best"), slightly larger than the dots so its
                    // optical area matches theirs.
                    <path
                      d={starPath(isActive ? 9.5 : 8, isActive ? 4 : 3.4)}
                      transform={`translate(${x(dateMs(p.date))} ${y(p.rate)})`}
                      fill={storeColor.get(p.store) ?? seriesColors[0]}
                      stroke="var(--eb-theme-surface, var(--ion-background-color))"
                      strokeWidth={1.5}
                      pointerEvents="none"
                      data-testid="price-best-marker"
                    />
                  ) : (
                    <circle
                      cx={x(dateMs(p.date))}
                      cy={y(p.rate)}
                      r={isActive ? 7 : 5}
                      fill={storeColor.get(p.store) ?? seriesColors[0]}
                      stroke="var(--eb-theme-surface, var(--ion-background-color))"
                      strokeWidth={2}
                      pointerEvents="none"
                    />
                  )}
                </g>
              );
            })}
          </g>
        </svg>
        <D3Tooltip
          visible={tooltip.visible}
          position={tooltip.position}
          containerWidth={dimensions.width}
          containerHeight={dimensions.height}
        >
          {tooltip.point && (
            <div style={{ fontSize: `${scaledFonts.tooltip}px` }}>
              <div style={{ fontWeight: 600 }}>
                {formatRate(
                  tooltip.point.rate,
                  currency,
                  detail.basis.displayUnit,
                )}
              </div>
              <div>
                {formatDayKey(tooltip.point.date)} at {tooltip.point.store}
              </div>
              {tooltip.point.size && <div>Size: {tooltip.point.size}</div>}
            </div>
          )}
        </D3Tooltip>
      </>
    );
  };

  const listed = showAll ? products : products.slice(0, LIST_PREVIEW);

  return (
    <ChartLayout
      legendHeader={legendHeader}
      isLoading={isLoading || (detailLoading && !detail)}
      isEmpty={!isLoading && !error && products.length === 0}
      emptyMessage="Buy a product twice on scanned receipts and its price history shows up here."
      chart={renderChart}
      legend={
        <div className="rr-panel" data-testid="prices-legend">
          {error && (
            <p className="rr-basis" data-testid="prices-error">
              We could not load this report.{' '}
              <button type="button" className="rr-retry" onClick={reload}>
                Try again
              </button>
            </p>
          )}

          {selectedSummary && detail && (
            <div className="rr-stat-grid">
              <div className="rr-stat">
                <span className="rr-stat__label">Latest</span>
                <span className="rr-stat__value">
                  {formatRate(
                    selectedSummary.latest,
                    currency,
                    selectedSummary.basis.displayUnit,
                  )}
                </span>
                <span className="rr-stat__sub">
                  {formatDayKey(selectedSummary.latestDate)}
                </span>
              </div>
              <div className="rr-stat">
                <span className="rr-stat__label">Best</span>
                <span className="rr-stat__value">
                  {formatRate(
                    selectedSummary.best,
                    currency,
                    selectedSummary.basis.displayUnit,
                  )}
                </span>
                <span className="rr-stat__sub">
                  {selectedSummary.bestStore},{' '}
                  {formatDayKey(selectedSummary.bestDate)}
                </span>
              </div>
            </div>
          )}
          {selectedSummary && detail && (
            <p className="rr-basis" data-testid="prices-ring-note">
              Each dot is one purchase, colored by store; the star is your best
              price.
            </p>
          )}
          {activePoint && (
            <button
              type="button"
              className="rr-row rr-row--button"
              data-testid="detail-view-receipt"
              onClick={() => openReceipt(activePoint.rcptId)}
            >
              <span className="rr-row__name">
                View the {formatDayKey(activePoint.date)} receipt
              </span>
            </button>
          )}
          {detail && detail.stores.length > 0 && (
            <ul className="rr-rows" data-testid="prices-stores">
              {detail.stores.map((s) => (
                <li key={s.store} className="rr-row">
                  <span
                    className="rr-swatch"
                    style={{ background: storeColor.get(s.store) }}
                  />
                  <span className="rr-row__name">{s.store}</span>
                  <span className="rr-row__sub">
                    {s.purchases} purchase{s.purchases === 1 ? '' : 's'}
                  </span>
                  <span className="rr-row__value">
                    {formatRate(s.median, currency, detail.basis.displayUnit)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {detail?.community && (
            <p className="rr-basis" data-testid="prices-community-note">
              The shaded band is the typical range in your area (anonymous, from
              20 or more shoppers).
            </p>
          )}
          {detail &&
            (() => {
              const sizeChange = detectSizeChange(detail.sizes);
              if (!sizeChange) return null;
              return (
                <p className="rr-basis" data-testid="prices-size-change">
                  Package size {sizeChange.shrank ? 'shrank' : 'grew'}:{' '}
                  {sizeChange.from} to {sizeChange.to} since{' '}
                  {formatDayKey(sizeChange.since)}. Per-unit prices above
                  already account for it.
                </p>
              );
            })()}
          {selectedSummary && selectedSummary.basis.coveragePct < 100 && (
            <p className="rr-basis">
              Priced per {selectedSummary.basis.displayUnit} from{' '}
              {selectedSummary.basis.coveragePct}% of purchases; the rest were
              printed without a comparable size.
            </p>
          )}

          <ul className="rr-rows" data-testid="prices-product-list">
            {listed.map((p) => (
              <li key={p.prod}>
                <button
                  type="button"
                  className={`rr-row rr-row--button${
                    p.prod === effectiveProd ? ' rr-row--selected' : ''
                  }`}
                  data-testid={`prices-row-${p.prod}`}
                  onClick={() => setSelectedProd(p.prod)}
                >
                  <span className="rr-row__name">{p.name}</span>
                  <span className="rr-row__value">
                    {formatRate(p.typical, currency, p.basis.displayUnit)}
                  </span>
                  <span
                    className={`rr-row__pct ${
                      p.trend.state !== 'ready' ||
                      p.trend.pct === null ||
                      Math.abs(p.trend.pct) < 0.05
                        ? 'rr-row__pct--muted'
                        : p.trend.pct > 0
                          ? 'rr-row__pct--up'
                          : 'rr-row__pct--down'
                    }`}
                  >
                    {p.trend.state === 'ready' && p.trend.pct !== null
                      ? formatPct(p.trend.pct)
                      : '···'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {products.length > LIST_PREVIEW && (
            <button
              type="button"
              className="rr-retry"
              data-testid="prices-show-all"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? 'Show fewer' : `Show all ${products.length} products`}
            </button>
          )}
          {data && <BasisNote window={data.window} />}
        </div>
      }
    />
  );
};

export default PricesReport;
