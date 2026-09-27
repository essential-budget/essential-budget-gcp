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

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonRadio,
  IonRadioGroup,
  IonSearchbar,
} from '@ionic/react';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { scaleLinear, scaleTime } from 'd3-scale';
import { line as d3Line, area as d3Area, curveStepAfter } from 'd3-shape';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import ChartLayout from '@/features/budget-tracker/reports/components/charts/ChartLayout';
import TreeLegend, {
  type TreeLegendItem,
} from '@/features/budget-tracker/reports/components/charts/d3/TreeLegend';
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
  fitZoomForSpan,
  isPriceZoom,
  priceWindow,
  type PriceZoom,
} from './reportPeriodWindow';
import { resolveRangedPeriod } from './receiptRangedPeriod';
import { useReceiptReport } from './useReceiptReport';
import { useThemeSeriesColors } from './useThemeSeriesColors';
import {
  BasisNote,
  purchaseCountLabel,
  receiptCountLabel,
  ReportNote,
  starPath,
} from './ReportPrimitives';
import { formatRate, formatPct, formatDayKey } from './reportFormat';
import './receipt-reports.scss';

interface PricesReportProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
  /** Registers the toolbar gear handler (chart settings modal pattern). */
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
  /** Zoom window from the toolbar period dropdown (default: the year). */
  selectedPeriod?: PeriodType;
  /** Toolbar arrow offset: 0 = the window containing today. */
  periodOffset?: number;
  /**
   * Lets the report re-aim the toolbar itself when a product is selected:
   * it picks the tightest zoom + offset showing that product's WHOLE
   * purchase history, so selecting a product never lands on a blank or
   * one-dot window. Fires once per selection; the user's manual navigation
   * afterwards is never overridden. Must NOT persist the period as the
   * user's saved preference.
   */
  onAutoFitPeriod?: (period: PeriodType, offset: number) => void;
  onDateRangeChange?: (text: string) => void;
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
}

/** Separates product and variant in nested list ids (never printable). */
const TREE_SEP = '\u001F';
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

type PriceLabelBy = 'receipt' | 'product';

const PricesReport: React.FC<PricesReportProps> = ({
  budgetId,
  currency,
  legendHeader,
  onToolbarSettingsClick,
  selectedPeriod = 'yearly',
  periodOffset = 0,
  onAutoFitPeriod,
  onDateRangeChange,
  onNavigationStateChange,
}) => {
  const { isMobile } = useApp();
  const { colors: seriesColors } = useThemeSeriesColors();
  const { fontSize } = useFontSize();
  const scaledFonts = useMemo(() => getScaledChartFonts(), [fontSize]);
  // Server-side product search: the list is capped to the top 50 by spend,
  // so search is how every other product stays reachable. The searchbar
  // debounces; each committed query is a new fetcher identity, which the
  // report hook treats as a refetch.
  const [productQuery, setProductQuery] = useState('');
  const fetchPrices = useCallback(
    (id: string) =>
      receiptApiService.getPricesReport(id, productQuery || undefined),
    [productQuery],
  );
  const { data, isLoading, error, reload } = useReceiptReport(
    budgetId,
    fetchPrices,
  );

  // Atomic selection: the product AND (optionally) one receipt-name variant,
  // set together so a product switch can never carry a stale variant.
  const [selection, setSelection] = useState<{
    prod: string;
    name: string | null;
  } | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [labelBy, setLabelBy] = useState<PriceLabelBy>('receipt');

  // Toolbar gear -> the chart settings modal (standard pattern; double-wrap
  // so React's functional updates do not invoke the handler immediately).
  useEffect(() => {
    onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));
    return () => onToolbarSettingsClick?.(() => null);
  }, [onToolbarSettingsClick]);

  // Load + persist the label choice like every other configurable chart.
  useEffect(() => {
    let cancelled = false;
    StorageUtils.getReceiptPricesSettings().then((saved) => {
      if (!cancelled && saved?.labelBy) setLabelBy(saved.labelBy);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const changeLabelBy = (next: PriceLabelBy) => {
    setLabelBy(next);
    void StorageUtils.saveReceiptPricesSettings({ labelBy: next });
  };

  // Grouping is always canonical; this only changes which NAME labels a
  // product: how your receipts print it, or the clean product name (the
  // taxonomy keys are plain words, so sentence case is the display form).
  const labelName = (p: { prod: string; name: string }) =>
    labelBy === 'product'
      ? p.prod.charAt(0).toUpperCase() + p.prod.slice(1)
      : p.name;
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
    selection && products.some((p) => p.prod === selection.prod)
      ? selection.prod
      : (products[0]?.prod ?? null);
  // The variant filter applies only while its product is the effective one.
  const nameFilter =
    selection && selection.prod === effectiveProd ? selection.name : null;

  useEffect(() => {
    if (!effectiveProd) {
      setDetail(null);
      return;
    }
    const id = ++detailReq.current;
    setDetailLoading(true);
    setActivePoint(null);
    receiptApiService
      .getPriceDetail(budgetId, effectiveProd, nameFilter ?? undefined)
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
  }, [budgetId, effectiveProd, nameFilter, data]);

  // The nested product list: parent rows carry the typical rate + trend, and
  // a product with several receipt-name variants expands to them, each
  // selectable to see that name's history alone.
  const treeItems = useMemo<TreeLegendItem[]>(
    () =>
      products.map((p) => {
        const ready = p.trend.state === 'ready' && p.trend.pct !== null;
        return {
          id: p.prod,
          name: labelName(p),
          value: p.typical,
          color: 'transparent',
          metadata: {
            valueLabel: formatRate(p.typical, currency, p.basis.displayUnit),
            deltaLabel: ready ? formatPct(p.trend.pct!) : '···',
            deltaTone:
              !ready || Math.abs(p.trend.pct!) < 0.05
                ? 'muted'
                : p.trend.pct! > 0
                  ? 'up'
                  : 'down',
          },
          // Every product expands to its receipt-name variants, even a single
          // one: the affordance stays uniform, and under the Product names
          // label the child still reveals how the receipts print it.
          children:
            p.names.length > 0
              ? p.names.map((v) => ({
                  id: `${p.prod}${TREE_SEP}${v.name}`,
                  name: v.name,
                  value: v.n,
                  color: 'transparent',
                  metadata: {
                    valueLabel: `${v.n} purchase${v.n === 1 ? '' : 's'}`,
                  },
                }))
              : undefined,
        };
      }),
    // labelName reads labelBy; the memo must re-run when the setting flips.
    [products, currency, labelBy],
  );

  const selectedSummary: PriceProductSummary | undefined = products.find(
    (p) => p.prod === effectiveProd,
  );

  // The calendar zoom window from the toolbar control. Panel stats (Latest,
  // Best, typical per store) stay ALL-TIME; only the chart zooms. Resolve
  // leftovers (Pay Period, Daily) before the first paint: applying a
  // pay-period offset of -10 as years painted 2016 for 2026 purchases.
  const { period: rangedPeriod, offset: zoomOffset } = resolveRangedPeriod(
    'receipt-prices',
    selectedPeriod,
    periodOffset,
  );
  const zoom: PriceZoom = isPriceZoom(rangedPeriod) ? rangedPeriod : 'yearly';
  const window = useMemo(
    () => priceWindow(zoom, zoomOffset, new Date()),
    [zoom, zoomOffset],
  );

  useEffect(() => {
    // Narrow toolbars get two-digit years so the label fits its button.
    onDateRangeChange?.(
      isMobile ? compactRangeLabel(window.label) : window.label,
    );
  }, [window, isMobile, onDateRangeChange]);

  // Auto-fit ONCE per selection: when a product (or variant) is chosen and
  // the current window does not already show every purchase, re-aim the
  // toolbar at the tightest zoom + offset that shows the whole history.
  // Selecting a product means "show me its price history"; a one-dot month
  // beside a six-purchase panel stat reads as a bug (2026-08-06 review).
  // Marked before the visibility check so the user's own zooming and paging
  // afterwards is never fought.
  const fittedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!detail || !onAutoFitPeriod) return;
    const fitKey = `${effectiveProd}|${nameFilter ?? ''}`;
    if (fittedFor.current === fitKey) return;
    fittedFor.current = fitKey;
    if (detail.points.length === 0) return;
    const inWindow = (d: string) =>
      d >= window.startKey && d < window.endKeyExclusive;
    if (detail.points.every((p) => inWindow(p.date))) return;
    // Points are chronological (oldest first, pinned by a backend test).
    const fit = fitZoomForSpan(
      detail.points[0].date,
      detail.points[detail.points.length - 1].date,
      new Date(),
    );
    if (fit.zoom !== zoom || fit.offset !== zoomOffset) {
      onAutoFitPeriod(fit.zoom, fit.offset);
    }
  }, [
    detail,
    zoom,
    zoomOffset,
    window,
    effectiveProd,
    nameFilter,
    onAutoFitPeriod,
  ]);
  useEffect(() => {
    // Back is allowed while any receipt in the report predates the window.
    const first = data?.window.firstDate ?? null;
    onNavigationStateChange?.(
      first !== null && first < window.startKey,
      zoomOffset < 0,
    );
  }, [data, window, zoomOffset, onNavigationStateChange]);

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
        <ReportNote>
          <p className="rr-basis" data-testid="prices-window-empty">
            No purchases of {labelName(detail)} in {window.label}. Choose
            another period with the date control above.
          </p>
        </ReportNote>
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
    // The year view reads in months: every month start inside the domain
    // (every other month on narrow screens), generated explicitly so January
    // is never skipped and the next year's boundary tick never appears.
    // Other zooms keep the width-driven count.
    const monthTicks = (): Date[] => {
      // The domain keys anchor at noon UTC (dateMs), so a boundary month
      // start sits a few hours "outside" the domain. Compare with a one-day
      // tolerance: only a genuinely mid-month domain start skips its month,
      // and the exclusive end never re-admits the next year's January.
      const DAY_MS = 36 * 3600 * 1000;
      const [start, end] = x.domain() as [Date, Date];
      const out: Date[] = [];
      const d = new Date(start.getFullYear(), start.getMonth(), 1);
      if (start.getTime() - d.getTime() > DAY_MS) d.setMonth(d.getMonth() + 1);
      for (
        ;
        end.getTime() - d.getTime() > DAY_MS;
        d.setMonth(d.getMonth() + 1)
      ) {
        out.push(new Date(d));
      }
      return out.filter((_, i) => innerW >= 640 || i % 2 === 0);
    };
    const ticksX =
      zoom === 'yearly'
        ? monthTicks()
        : x.ticks(Math.max(3, Math.min(7, Math.floor(innerW / 90))));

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

    // Best is ALL-TIME and SERVER-DECIDED (detail.bestIdx, raw-rate ties
    // broken toward the latest date), so the star and the panel's Best stat
    // always name the same purchase; re-deriving it here from the rounded
    // display rates picked a different purchase on near-ties. The star only
    // draws when that purchase falls inside the visible window.
    const best: PricePoint | undefined = detail.points[detail.bestIdx];

    return (
      <>
        <svg
          width={dimensions.width}
          height={dimensions.height}
          role="img"
          aria-label={`${labelName(detail)} price over time`}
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
                textAnchor={
                  x(t) < 14 ? 'start' : x(t) > innerW - 14 ? 'end' : 'middle'
                }
                fontSize={scaledFonts.xAxisTick}
                fill="var(--ion-color-medium)"
              >
                {zoom === 'yearly'
                  ? t.toLocaleDateString('en-US', { month: 'short' })
                  : formatDayKey(t.toISOString().slice(0, 10))}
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

            {/* Your purchases: one recessive line per store, in the store's
                color, connecting that store's purchases. A single line across
                stores would zigzag between price levels on every store switch
                and read as noise (owner feedback 2026-07-25). */}
            {[
              ...points.reduce((m, p) => {
                const arr = m.get(p.store);
                if (arr) arr.push(p);
                else m.set(p.store, [p]);
                return m;
              }, new Map<string, PricePoint[]>()),
            ].map(([store, pts]) => (
              <path
                key={store}
                d={lineGen(pts) ?? undefined}
                fill="none"
                stroke={storeColor.get(store) ?? seriesColors[0]}
                strokeOpacity={0.5}
                strokeWidth={2}
                data-testid={`price-store-line-${store}`}
              />
            ))}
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
                  {!isBest && (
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
            {best !== undefined && points.includes(best) && (
              // Best price: a star in the store's own color (shape carries
              // "best"), slightly larger than the dots so its optical area
              // matches theirs. Rendered AFTER every dot so a coincident
              // purchase at the same date and price can never paint over it.
              <path
                d={starPath(
                  activePoint === best ? 9.5 : 8,
                  activePoint === best ? 4 : 3.4,
                )}
                transform={`translate(${x(dateMs(best.date))} ${y(best.rate)})`}
                fill={storeColor.get(best.store) ?? seriesColors[0]}
                stroke="var(--eb-theme-surface, var(--ion-background-color))"
                strokeWidth={1.5}
                pointerEvents="none"
                data-testid="price-best-marker"
              />
            )}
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

  return (
    <>
      <ChartLayout
        legendHeader={legendHeader}
        isLoading={(isLoading && !data) || (detailLoading && !detail)}
        isEmpty={!isLoading && !error && products.length === 0 && !productQuery}
        emptyMessage="Buy a product twice on scanned receipts and its price history shows up here."
        chart={renderChart}
        legend={
          <div className="rr-panel" data-testid="prices-legend">
            {error && (
              <p className="rr-basis" data-testid="prices-error">
                We could not load this report.{' '}
                <button type="button" className="rr-link" onClick={reload}>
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
                Each dot is one purchase, colored by store; the star is your
                best price.
              </p>
            )}
            {detail &&
              (() => {
                // Honesty line: the panel stats are all-time while the chart
                // obeys the toolbar window, so say when the window hides
                // purchases instead of letting the two disagree silently.
                const shown = detail.points.filter(
                  (p) =>
                    p.date >= window.startKey &&
                    p.date < window.endKeyExclusive,
                ).length;
                if (shown >= detail.points.length) return null;
                return (
                  <p className="rr-basis" data-testid="prices-window-note">
                    Showing {shown} of {detail.points.length} purchases in{' '}
                    {window.label}.
                  </p>
                );
              })()}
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
            {/* The product basis (D-123): what THIS product's numbers rest
                on. All-time like the panel stats (the toolbar zoom never
                changes it), narrowed by the variant like the series, and
                separate from the list footer below, which covers every
                receipt. Hidden when a backend without the field answers
                (the app and the API deploy separately). */}
            {detail?.window && (
              <BasisNote
                window={detail.window}
                lead={`Based on ${purchaseCountLabel(detail.points.length)} on ${receiptCountLabel(detail.window.receipts)}`}
                testId="prices-product-basis"
              />
            )}
            {detail?.community && (
              <p className="rr-basis" data-testid="prices-community-note">
                The shaded band is the typical range in your area (anonymous,
                from 20 or more shoppers).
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

            <IonSearchbar
              value={productQuery}
              onIonInput={(e) => setProductQuery(e.detail.value ?? '')}
              placeholder="Search your products"
              debounce={300}
              data-testid="prices-search"
            />
            {productQuery && data && data.products.length === 0 && (
              <p className="rr-basis" data-testid="prices-no-matches">
                No products match your search.
              </p>
            )}
            <div data-testid="prices-product-list">
              <TreeLegend
                items={treeItems}
                formatValue={(v) => String(v)}
                onItemHover={() => {}}
                onItemClick={(item) => {
                  const sep = item.id.indexOf(TREE_SEP);
                  if (sep === -1) {
                    setSelection({ prod: item.id, name: null });
                  } else {
                    setSelection({
                      prod: item.id.slice(0, sep),
                      name: item.id.slice(sep + 1),
                    });
                  }
                }}
                selectedItemId={
                  effectiveProd
                    ? nameFilter
                      ? `${effectiveProd}${TREE_SEP}${nameFilter}`
                      : effectiveProd
                    : null
                }
                isMobile={isMobile}
                fontSize={scaledFonts.legend}
                defaultExpandLevel={0}
              />
            </div>
            {data && data.totalProducts > data.products.length && (
              <p className="rr-basis" data-testid="prices-cap-note">
                {productQuery
                  ? `Showing the first ${data.products.length} of ${data.totalProducts} matches.`
                  : `Showing your top ${data.products.length} of ${data.totalProducts} products by spending. Search to see the rest.`}
              </p>
            )}
            {data && (
              <BasisNote
                window={data.window}
                lead={`Your product list covers ${receiptCountLabel(data.window.receipts)}`}
              />
            )}
          </div>
        }
      />
      <StandardModalLayout
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        title="Chart Settings - Price History"
        hideSave
      >
        <IonList inset>
          <IonListHeader>Label products by</IonListHeader>
          <IonRadioGroup
            value={labelBy}
            onIonChange={(e) => changeLabelBy(e.detail.value as PriceLabelBy)}
          >
            <IonItem lines="none">
              <IonLabel>Receipt names</IonLabel>
              <IonRadio
                slot="end"
                value="receipt"
                data-testid="prices-label-receipt"
              />
            </IonItem>
            <IonItem lines="none">
              <IonLabel>Product names</IonLabel>
              <IonRadio
                slot="end"
                value="product"
                data-testid="prices-label-product"
              />
            </IonItem>
          </IonRadioGroup>
        </IonList>
      </StandardModalLayout>
    </>
  );
};

export default PricesReport;
