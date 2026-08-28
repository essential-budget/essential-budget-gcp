/**
 * Spending report (reports rebuild): stacked bars of what was actually PAID
 * on receipts, grouped by department or by store. The standard toolbar date
 * range control drives the view (owner direction 2026-07-24): the period is
 * the BAR GRANULARITY (Monthly = 12 monthly bars, Quarterly = 8 quarterly
 * bars, Yearly = 5 yearly bars) and the arrows shift the window one bucket
 * at a time over the server's five-year monthly series. The grouping lives
 * in the standard chart settings modal behind the Reports toolbar gear,
 * persisted via StorageUtils. Totals are receipt totals allocated exactly
 * server-side, so a bar's stack always sums to the money that left the
 * account.
 *
 * Chart rules: theme palette series colors in fixed entity order (colors
 * follow the entity across windows, never the window's ranking), 2px
 * surface gaps between stacked segments, thin bars, one axis, no smoothing,
 * D3Tooltip capped at 3 lines.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonRadio,
  IonRadioGroup,
} from '@ionic/react';
import { scaleBand, scaleLinear } from 'd3-scale';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import { StorageUtils } from '@/core/utils/StorageUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ChartLayout from '@/features/budget-tracker/reports/components/charts/ChartLayout';
import TreeLegend, {
  type TreeLegendItem,
} from '@/features/budget-tracker/reports/components/charts/d3/TreeLegend';
import D3Tooltip, {
  type TooltipPosition,
} from '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip';
import type { PeriodType } from '@/features/budget-tracker/reports/components/charts/PeriodSelector';
import { useReceiptReport, fetchSpendingReport } from './useReceiptReport';
import { useThemeSeriesColors } from './useThemeSeriesColors';
import { BasisNote, ReportNote } from './ReportPrimitives';
import { formatMoney } from './reportFormat';
import {
  compactRangeLabel,
  spendingWindow,
  type SpendingBucket,
  type SpendingGranularity,
} from './reportPeriodWindow';
import { resolveRangedPeriod } from './receiptRangedPeriod';
import './receipt-reports.scss';

interface SpendingReportProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
  /** Registers the toolbar gear handler (chart settings modal pattern). */
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
  /** Bar granularity from the toolbar period dropdown. */
  selectedPeriod?: PeriodType;
  /** Toolbar arrow offset: 0 = the window ending now, negative = the past. */
  periodOffset?: number;
  onDateRangeChange?: (text: string) => void;
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
}

type SpendMode = 'departments' | 'stores';

/** Series beyond this fold into "Other" (fixed hue order, never cycled). */
const MAX_SERIES = 8;

interface TooltipData {
  label: string;
  totalCents: number;
  receipts: number;
  top: Array<{ label: string; cents: number }>;
  /** Set when the tooltip is scoped to ONE tapped segment; the bar total
   * stays in the same tooltip so whole-bar context is never lost. */
  series: { label: string; cents: number } | null;
}

const SpendingReport: React.FC<SpendingReportProps> = ({
  budgetId,
  currency,
  legendHeader,
  onToolbarSettingsClick,
  selectedPeriod = 'monthly',
  periodOffset = 0,
  onDateRangeChange,
  onNavigationStateChange,
}) => {
  const { isMobile } = useApp();
  const { colors: seriesColors, disabled: disabledColor } =
    useThemeSeriesColors();
  const { fontSize } = useFontSize();
  const scaledFonts = useMemo(() => getScaledChartFonts(), [fontSize]);
  const { data, isLoading, error, reload } = useReceiptReport(
    budgetId,
    fetchSpendingReport,
  );
  const [mode, setMode] = useState<SpendMode>('departments');
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  // Sticky selection, settable from EITHER side: tapping a bar segment or a
  // legend row highlights that series in both places (hover stays transient).
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data: TooltipData | null;
  }>({ visible: false, position: { x: 0, y: 0 }, data: null });
  // A tap's synthetic mouseenter must not open the hover tooltip: touch has
  // no pointer to leave with, so it would stick over the chart (the same
  // D-045 mechanism TreeLegend guards against).
  const lastTouchAt = useRef(0);

  const hideTooltip = () =>
    setTooltip({ visible: false, position: { x: 0, y: 0 }, data: null });

  // Toolbar gear -> the chart settings modal (standard pattern; double-wrap
  // so React's functional updates do not invoke the handler immediately).
  useEffect(() => {
    onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));
    return () => onToolbarSettingsClick?.(() => null);
  }, [onToolbarSettingsClick]);

  // Load + persist the grouping like every other configurable chart.
  useEffect(() => {
    let cancelled = false;
    StorageUtils.getReceiptSpendingSettings().then((saved) => {
      if (!cancelled && saved?.groupBy) setMode(saved.groupBy);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const changeMode = (next: SpendMode) => {
    setMode(next);
    void StorageUtils.saveReceiptSpendingSettings({ groupBy: next });
  };

  const { period: rangedPeriod, offset: rangedOffset } = resolveRangedPeriod(
    'receipt-spending',
    selectedPeriod,
    periodOffset,
  );
  const granularity: SpendingGranularity =
    rangedPeriod === 'quarterly' || rangedPeriod === 'yearly'
      ? rangedPeriod
      : 'monthly';

  // The visible window of aggregated buckets (calendar-continuous, zeros
  // filled), plus the range text and arrow bounds for the toolbar. A leftover
  // Pay Period / Weekly offset is not in months: resolve first so the first
  // paint is the current span, not 10 months back.
  const window = useMemo(
    () =>
      data
        ? spendingWindow(data.months, granularity, rangedOffset, new Date())
        : null,
    [data, granularity, rangedOffset],
  );

  useEffect(() => {
    // Narrow toolbars get two-digit years so the label fits its button.
    if (window) {
      onDateRangeChange?.(
        isMobile ? compactRangeLabel(window.rangeLabel) : window.rangeLabel,
      );
    }
  }, [window, isMobile, onDateRangeChange]);
  useEffect(() => {
    if (window) onNavigationStateChange?.(window.canPrev, window.canNext);
  }, [window, onNavigationStateChange]);

  // Series in the server's fixed all-time order, so an entity keeps its
  // color across windows; totals are recomputed over the VISIBLE window.
  const series = useMemo(() => {
    if (!data || !window) return [];
    const source = mode === 'departments' ? data.departments : data.stores;
    const sourceOf = (b: SpendingBucket) =>
      mode === 'departments' ? b.byDepartment : b.byStore;
    const sumFor = (key: string) =>
      window.buckets.reduce((s, b) => s + (sourceOf(b)[key] ?? 0), 0);
    const head = source.slice(0, MAX_SERIES);
    const headKeys = new Set(head.map((s) => s.key));
    const entries = head
      .map((s, i) => ({
        key: s.key,
        label: s.label,
        totalCents: sumFor(s.key),
        color: seriesColors[i % seriesColors.length],
      }))
      .filter((s) => s.totalCents > 0);
    const otherTotal = window.buckets.reduce(
      (sum, b) =>
        sum +
        Object.entries(sourceOf(b))
          .filter(([k]) => !headKeys.has(k))
          .reduce((x, [, v]) => x + v, 0),
      0,
    );
    if (otherTotal > 0) {
      entries.push({
        key: '__other__',
        // Named for what it actually holds: series beyond the top 8. A bare
        // "Other" collided with the real fallback department, which displays
        // as "Everything else", and one tooltip could show both (D-049).
        label:
          mode === 'departments' ? 'Smaller departments' : 'Smaller stores',
        totalCents: otherTotal,
        color: disabledColor,
      });
    }
    return entries;
  }, [data, window, mode, seriesColors, disabledColor]);

  // A selection only survives while its series exists in the visible window
  // (switching Departments/Stores or paging periods rebuilds the series).
  useEffect(() => {
    if (selectedKey !== null && !series.some((s) => s.key === selectedKey)) {
      setSelectedKey(null);
    }
  }, [series, selectedKey]);

  // Legend-side toggle; any chart tooltip belongs to the previous state, so
  // it hides rather than describing a selection that just changed.
  const toggleSelectedKey = (key: string) => {
    setSelectedKey((current) => (current === key ? null : key));
    hideTooltip();
  };

  const foldedKeys = useMemo(() => {
    if (!data) return new Set<string>();
    const source = mode === 'departments' ? data.departments : data.stores;
    return new Set(source.slice(0, MAX_SERIES).map((s) => s.key));
  }, [data, mode]);

  const bucketValue = (bucket: SpendingBucket, key: string): number => {
    const source =
      mode === 'departments' ? bucket.byDepartment : bucket.byStore;
    if (key === '__other__') {
      return Object.entries(source)
        .filter(([k]) => !foldedKeys.has(k))
        .reduce((s, [, v]) => s + v, 0);
    }
    return source[key] ?? 0;
  };

  // Legend reads largest-first for the shown window (the folded "Other"
  // stays last). Only the legend sorts: the series order keys the stack
  // segment colors, which must stay stable while paging periods.
  const legendItems = useMemo<TreeLegendItem[]>(
    () =>
      [...series]
        .sort((a, b) =>
          a.key === '__other__'
            ? 1
            : b.key === '__other__'
              ? -1
              : b.totalCents - a.totalCents,
        )
        .map((s) => ({
          id: s.key,
          name: s.label,
          value: s.totalCents,
          color: s.color,
        })),
    [series],
  );

  const renderChart = (dimensions: { width: number; height: number }) => {
    if (!data || data.months.length === 0 || !window) return null;
    const buckets = window.buckets;
    if (buckets.every((b) => b.receipts === 0)) {
      return (
        <ReportNote>
          <p className="rr-basis" data-testid="spending-window-empty">
            No receipts from {window.rangeLabel}. Choose another period with the
            date control above.
          </p>
        </ReportNote>
      );
    }
    const margin = { top: 12, right: 8, bottom: 28, left: 56 };
    const innerW = Math.max(dimensions.width - margin.left - margin.right, 10);
    const innerH = Math.max(dimensions.height - margin.top - margin.bottom, 10);

    const x = scaleBand<string>()
      .domain(buckets.map((b) => b.key))
      .range([0, innerW])
      .paddingInner(0.25)
      .paddingOuter(0.1);
    const maxTotal = Math.max(...buckets.map((b) => b.totalCents), 1);
    // nice(4) matches ticks(4) below: without the count, d3 nices for its
    // default 10 ticks, so the top DRAWN gridline could land below the
    // tallest bar and the bar looked clipped past the axis.
    const y = scaleLinear().domain([0, maxTotal]).nice(4).range([innerH, 0]);
    const barW = Math.min(x.bandwidth(), 48);
    const barPad = (x.bandwidth() - barW) / 2;

    // Thin the bucket labels when they would collide.
    const labelEvery = Math.max(1, Math.ceil(buckets.length / (innerW / 64)));

    const ticks = y.ticks(4);

    return (
      <>
        <svg
          width={dimensions.width}
          height={dimensions.height}
          role="img"
          aria-label="Receipt spending"
          // Empty-space tap: clear the selection and dismiss the tooltip
          // (bar and segment taps stopPropagation before reaching here).
          onClick={() => {
            setSelectedKey(null);
            hideTooltip();
          }}
        >
          <g transform={`translate(${margin.left},${margin.top})`}>
            {ticks.map((t) => (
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
                  {formatMoney(t, currency).replace(/\.00$/, '')}
                </text>
              </g>
            ))}
            {buckets.map((bucket) => {
              let cursor = innerH;
              const segments = series
                .map((s) => ({ s, cents: bucketValue(bucket, s.key) }))
                .filter((seg) => seg.cents > 0);
              const localPoint = (event: React.MouseEvent<SVGElement>) => {
                const svg = (event.currentTarget as SVGGraphicsElement)
                  .ownerSVGElement;
                // jsdom (and some odd embeds) lack the SVG geometry APIs; a
                // corner-anchored tooltip beats a crashed click handler.
                const ctm =
                  svg && typeof svg.getScreenCTM === 'function'
                    ? svg.getScreenCTM()
                    : null;
                if (!svg || !ctm || typeof svg.createSVGPoint !== 'function') {
                  return { x: 0, y: 0 };
                }
                const pt = svg.createSVGPoint();
                pt.x = event.clientX;
                pt.y = event.clientY;
                const local = pt.matrixTransform(ctm.inverse());
                return { x: local.x, y: local.y };
              };
              const wholeBarData = (): TooltipData => ({
                label: bucket.label,
                totalCents: bucket.totalCents,
                receipts: bucket.receipts,
                top: segments
                  .slice()
                  .sort((a, b) => b.cents - a.cents)
                  .slice(0, 3)
                  .map((seg) => ({ label: seg.s.label, cents: seg.cents })),
                series: null,
              });
              return (
                <g
                  key={bucket.key}
                  transform={`translate(${(x(bucket.key) ?? 0) + barPad},0)`}
                  onTouchStart={() => {
                    lastTouchAt.current = Date.now();
                  }}
                  onMouseEnter={(event) => {
                    if (Date.now() - lastTouchAt.current < 1000) return;
                    setTooltip({
                      visible: true,
                      position: localPoint(event),
                      data: wholeBarData(),
                    });
                  }}
                  onMouseLeave={hideTooltip}
                >
                  {/* Invisible full-height hit target (bigger than the mark).
                      A tap here (bar area OFF any segment) shows the whole-bar
                      tooltip without touching the selection. */}
                  <rect
                    x={-barPad}
                    y={0}
                    width={x.bandwidth()}
                    height={innerH}
                    fill="transparent"
                    data-testid={`spending-bar-${bucket.key}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setTooltip({
                        visible: true,
                        position: localPoint(event),
                        data: wholeBarData(),
                      });
                    }}
                  />
                  {segments.map((seg, i) => {
                    // Segments stack at their TRUE positions; the visible 2px
                    // gap is carved off each non-top segment's top edge, so a
                    // busy bar's top always sits at the real total instead of
                    // drifting up 2px per segment (D-050).
                    const h = innerH - y(seg.cents);
                    const yTop = cursor - h;
                    cursor = yTop;
                    const activeKey = selectedKey ?? hoveredKey;
                    const dim = activeKey !== null && activeKey !== seg.s.key;
                    const isTop = i === segments.length - 1;
                    const gap = isTop ? 0 : 2;
                    return (
                      <rect
                        key={seg.s.key}
                        x={0}
                        y={yTop + gap}
                        width={barW}
                        height={Math.max(h - gap, 1)}
                        rx={isTop ? 4 : 0}
                        fill={seg.s.color}
                        opacity={dim ? 0.25 : 1}
                        style={{ cursor: 'pointer' }}
                        data-testid={`spending-segment-${bucket.key}-${seg.s.key}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          const next =
                            selectedKey === seg.s.key ? null : seg.s.key;
                          setSelectedKey(next);
                          if (next === null) {
                            hideTooltip();
                            return;
                          }
                          // Scoped to the tapped series, with the bar total
                          // kept in the same tooltip.
                          setTooltip({
                            visible: true,
                            position: localPoint(event),
                            data: {
                              label: bucket.label,
                              totalCents: bucket.totalCents,
                              receipts: bucket.receipts,
                              top: [],
                              series: {
                                label: seg.s.label,
                                cents: seg.cents,
                              },
                            },
                          });
                        }}
                      />
                    );
                  })}
                </g>
              );
            })}
            {buckets.map((bucket, i) =>
              i % labelEvery === 0 ? (
                <text
                  key={bucket.key}
                  x={(x(bucket.key) ?? 0) + x.bandwidth() / 2}
                  y={innerH + 18}
                  textAnchor="middle"
                  fontSize={scaledFonts.xAxisTick}
                  fill="var(--ion-color-medium)"
                >
                  {bucket.label}
                </text>
              ) : null,
            )}
          </g>
        </svg>
        <D3Tooltip
          visible={tooltip.visible}
          position={tooltip.position}
          containerWidth={dimensions.width}
          containerHeight={dimensions.height}
        >
          {tooltip.data && (
            <div style={{ fontSize: `${scaledFonts.tooltip}px` }}>
              {tooltip.data.series ? (
                <>
                  <div style={{ fontWeight: 600 }} data-testid="tooltip-series">
                    {tooltip.data.label}: {tooltip.data.series.label}{' '}
                    {formatMoney(tooltip.data.series.cents, currency)}
                  </div>
                  <div>
                    of {formatMoney(tooltip.data.totalCents, currency)} total (
                    {tooltip.data.receipts} receipt
                    {tooltip.data.receipts === 1 ? '' : 's'})
                  </div>
                </>
              ) : (
                <>
                  <div style={{ fontWeight: 600 }}>
                    {tooltip.data.label}:{' '}
                    {formatMoney(tooltip.data.totalCents, currency)}
                  </div>
                  <div>
                    {tooltip.data.receipts} receipt
                    {tooltip.data.receipts === 1 ? '' : 's'}
                  </div>
                  {tooltip.data.top.map((t) => (
                    <div key={t.label}>
                      {t.label}: {formatMoney(t.cents, currency)}
                    </div>
                  ))}
                </>
              )}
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
        isLoading={isLoading}
        isEmpty={!isLoading && !error && (!data || data.months.length === 0)}
        emptyMessage="Scan receipts and your monthly spending shows up here."
        chart={renderChart}
        legend={
          <div className="rr-panel" data-testid="spending-legend">
            {error && (
              <p className="rr-basis" data-testid="spending-error">
                We could not load this report.{' '}
                <button type="button" className="rr-link" onClick={reload}>
                  Try again
                </button>
              </p>
            )}
            <TreeLegend
              items={legendItems}
              formatValue={(v) => formatMoney(v, currency)}
              onItemHover={(item) =>
                setHoveredKey(item ? String(item.id) : null)
              }
              onItemClick={(item) => toggleSelectedKey(String(item.id))}
              selectedItemId={selectedKey}
              isMobile={isMobile}
              fontSize={scaledFonts.legend}
            />
            {data && <BasisNote window={data.window} />}
          </div>
        }
      />
      <StandardModalLayout
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        title="Chart Settings - Spending"
        hideSave
      >
        <IonList inset>
          <IonListHeader>Group spending by</IonListHeader>
          <IonRadioGroup
            value={mode}
            onIonChange={(e) => changeMode(e.detail.value as SpendMode)}
          >
            <IonItem lines="none">
              <IonLabel>Departments</IonLabel>
              <IonRadio
                slot="end"
                value="departments"
                data-testid="spending-mode-departments"
              />
            </IonItem>
            <IonItem lines="none">
              <IonLabel>Stores</IonLabel>
              <IonRadio
                slot="end"
                value="stores"
                data-testid="spending-mode-stores"
              />
            </IonItem>
          </IonRadioGroup>
        </IonList>
      </StandardModalLayout>
    </>
  );
};

export default SpendingReport;
