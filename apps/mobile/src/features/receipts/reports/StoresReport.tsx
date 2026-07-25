/**
 * Stores & Savings report (reports rebuild): for each product you buy
 * repeatedly, where it is cheapest among YOUR stores (medians on the
 * product's own price basis over the trailing year), the anonymous area
 * median when you share receipts, and an honest per-year switch estimate
 * built from your actual observed quantities (never extrapolated from a
 * too-short window).
 *
 * Rows render as HTML with a per-row SVG price strip (row-local scale; a
 * shared dollar axis across products of different units would be a lie).
 */

import React, { useMemo } from 'react';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import ChartLayout from '@/features/budget-tracker/reports/components/charts/ChartLayout';
import type { StoresRow } from '@my-eb-app/shared/schemas/budget-tracker';
import { useReceiptReport, fetchStoresReport } from './useReceiptReport';
import { useThemeSeriesColors } from './useThemeSeriesColors';
import {
  BasisNote,
  CommunityBanner,
  ReportStat,
  starPath,
} from './ReportPrimitives';
import { formatMoney, formatRate } from './reportFormat';
import './receipt-reports.scss';

interface StoresReportProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
}

/** Y of the strip's track line inside the SVG. */
const TRACK_Y = 14;

interface StripMarker {
  key: string;
  x: number;
  label: string;
  kind: 'store' | 'best' | 'area';
  color: string;
}

/**
 * One product's price strip: a visible price line from the row's cheapest
 * value to its priciest, every marker labeled with its name and price
 * DIRECTLY beneath its position (owner feedback 2026-07-24: without the
 * line and attached labels the markers read as meaningless slots). A tick
 * marks what you typically pay so the header number sits on the same scale.
 */
const PriceStrip: React.FC<{
  row: StoresRow;
  currency: string;
  colorOf: (store: string) => string;
  width: number;
  labelSize: number;
}> = ({ row, currency, colorOf, width, labelSize }) => {
  const values = [
    ...row.byStore.map((s) => s.median),
    ...(row.areaMedian !== null ? [row.areaMedian] : []),
    row.yourTypical,
  ];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = 14;
  const scale = (v: number) =>
    max === min
      ? width / 2
      : pad + ((v - min) / (max - min)) * (width - pad * 2);

  const rate = (v: number) => formatRate(v, currency, row.basis.displayUnit);
  const markers: StripMarker[] = [
    ...row.byStore.map((s) => ({
      key: s.store,
      x: scale(s.median),
      label: `${s.store} ${rate(s.median)}`,
      kind: (row.best?.source === s.store ? 'best' : 'store') as
        | 'best'
        | 'store',
      color: colorOf(s.store),
    })),
    ...(row.areaMedian !== null
      ? [
          {
            key: 'area',
            x: scale(row.areaMedian),
            label: `Your area ${rate(row.areaMedian)}`,
            kind: 'area' as const,
            color: 'var(--ion-color-medium)',
          },
        ]
      : []),
  ].sort((a, b) => a.x - b.x);

  // Two label lanes under the track: a label drops to the second lane when
  // it would collide with the previous label in its lane. A label near an
  // edge anchors to its marker (start or end aligned) instead of being
  // clamped toward the middle, so it never floats away from its glyph.
  const estHalf = (label: string) => (label.length * labelSize * 0.56) / 2;
  const laneEnds = [-Infinity, -Infinity];
  const laneStep = labelSize + 6;
  const lane0Y = TRACK_Y + 16 + labelSize;
  const placed = markers.map((m) => {
    const half = estHalf(m.label);
    let anchor: 'start' | 'middle' | 'end' = 'middle';
    let textX = m.x;
    if (m.x - half < 6) {
      anchor = 'start';
      textX = Math.max(m.x - 8, 2);
    } else if (m.x + half > width - 6) {
      anchor = 'end';
      textX = Math.min(m.x + 8, width - 2);
    }
    const startX =
      anchor === 'start'
        ? textX
        : anchor === 'end'
          ? textX - half * 2
          : textX - half;
    const lane = startX > laneEnds[0] + 8 ? 0 : 1;
    laneEnds[lane] = startX + half * 2;
    return { ...m, textX, anchor, textY: lane0Y + lane * laneStep };
  });
  const height = lane0Y + laneStep + 4;

  return (
    <svg
      width={width}
      height={height}
      role="img"
      aria-label={`${row.name} price by store`}
    >
      {/* The track extends past the marker range on both sides, so the
          cheapest and priciest markers visibly sit ON the line rather than
          capping it. */}
      <line
        x1={4}
        x2={width - 4}
        y1={TRACK_Y}
        y2={TRACK_Y}
        stroke="var(--ion-color-medium)"
        strokeOpacity={0.45}
        strokeWidth={2}
        strokeLinecap="round"
        data-testid="stores-strip-track"
      />
      {/* What you typically pay, anchored on the same scale. */}
      <line
        x1={scale(row.yourTypical)}
        x2={scale(row.yourTypical)}
        y1={TRACK_Y - 7}
        y2={TRACK_Y + 7}
        stroke="var(--ion-color-medium)"
        strokeWidth={2}
        data-testid="stores-your-tick"
      >
        <title>You typically pay {rate(row.yourTypical)}</title>
      </line>
      {placed.map((m) => (
        <g key={m.key}>
          {m.kind === 'area' ? (
            <rect
              x={m.x - 4}
              y={TRACK_Y - 4}
              width={8}
              height={8}
              transform={`rotate(45 ${m.x} ${TRACK_Y})`}
              fill="none"
              stroke="var(--ion-color-medium)"
              strokeWidth={2}
              data-testid="stores-area-marker"
            />
          ) : m.kind === 'best' ? (
            // Slightly larger than the dots: a star's optical area is
            // smaller than a circle of the same radius.
            <path
              d={starPath(7.5, 3.2)}
              transform={`translate(${m.x} ${TRACK_Y})`}
              fill={m.color}
              stroke="var(--eb-theme-surface, var(--ion-background-color))"
              strokeWidth={1.5}
              data-testid="stores-best-marker"
            />
          ) : (
            <circle
              cx={m.x}
              cy={TRACK_Y}
              r={5}
              fill={m.color}
              stroke="var(--eb-theme-surface, var(--ion-background-color))"
              strokeWidth={2}
            />
          )}
          <text
            x={m.textX}
            y={m.textY}
            textAnchor={m.anchor}
            fontSize={labelSize}
            fill="var(--eb-theme-text-muted, var(--ion-color-medium))"
          >
            {m.label}
          </text>
        </g>
      ))}
    </svg>
  );
};

/** Names the strip glyphs; without it the ring and diamond are guesswork. */
const MarkerKey: React.FC<{ showArea: boolean }> = ({ showArea }) => (
  <div className="rr-marker-key" data-testid="stores-marker-key">
    <span className="rr-marker-key__item">
      <svg width={16} height={16} aria-hidden="true">
        <circle cx={8} cy={8} r={5} fill="var(--ion-color-medium)" />
      </svg>
      a store&apos;s typical price
    </span>
    <span className="rr-marker-key__item">
      <svg width={16} height={16} aria-hidden="true">
        <path
          d={starPath(7, 3)}
          transform="translate(8 8)"
          fill="var(--ion-color-medium)"
        />
      </svg>
      cheapest reliable source
    </span>
    <span className="rr-marker-key__item">
      <svg width={16} height={16} aria-hidden="true">
        <line
          x1={8}
          x2={8}
          y1={3}
          y2={13}
          stroke="var(--ion-color-medium)"
          strokeWidth={2}
        />
      </svg>
      what you typically pay
    </span>
    {showArea && (
      <span className="rr-marker-key__item">
        <svg width={16} height={16} aria-hidden="true">
          <rect
            x={4}
            y={4}
            width={8}
            height={8}
            transform="rotate(45 8 8)"
            fill="none"
            stroke="var(--ion-color-medium)"
            strokeWidth={2}
          />
        </svg>
        your area&apos;s median
      </span>
    )}
  </div>
);

const StoresReport: React.FC<StoresReportProps> = ({
  budgetId,
  currency,
  legendHeader,
}) => {
  const { colors: seriesColors, disabled: disabledColor } =
    useThemeSeriesColors();
  const { fontSize } = useFontSize();
  const scaledFonts = useMemo(() => getScaledChartFonts(), [fontSize]);
  const { data, isLoading, error, reload } = useReceiptReport(
    budgetId,
    fetchStoresReport,
  );

  // Fixed store hue order: most-shopped first, color follows the store.
  const colorOf = useMemo(() => {
    const m = new Map<string, string>();
    (data?.stores ?? []).forEach((store, i) => {
      m.set(store, seriesColors[i % seriesColors.length]);
    });
    return (store: string) => m.get(store) ?? disabledColor;
  }, [data, seriesColors, disabledColor]);

  const renderRows = (dimensions: { width: number; height: number }) => {
    if (!data || data.rows.length === 0) return null;
    // Narrow layouts stack the savings under the strip (the --narrow row
    // modifier), so the strip can use the full width; wide layouts must
    // leave the savings column its room or the SVG overflows its grid cell.
    const isNarrow = dimensions.width < 640;
    const stripWidth = isNarrow
      ? Math.max(dimensions.width - 64, 160)
      : Math.min(dimensions.width - 300, 640);
    return (
      <div className="rr-stores" style={{ height: dimensions.height }}>
        <MarkerKey showArea={data.communityStatus === 'on'} />
        <CommunityBanner
          status={data.communityStatus}
          progressPct={data.communityProgressPct}
        />
        {data.rows.map((row) => (
          <div
            key={row.prod}
            className={`rr-store-row${isNarrow ? ' rr-store-row--narrow' : ''}`}
            data-testid={`stores-row-${row.prod}`}
          >
            <div className="rr-store-row__head">
              <span className="rr-store-row__name">{row.name}</span>
              <span className="rr-store-row__typical">
                you typically pay{' '}
                {formatRate(row.yourTypical, currency, row.basis.displayUnit)}
              </span>
            </div>
            <div
              className={`rr-store-row__saving${
                row.potentialCentsPerYear > 0
                  ? ''
                  : ' rr-store-row__saving--none'
              }`}
            >
              {row.potentialCentsPerYear > 0 && row.best ? (
                <>
                  <strong>
                    {formatMoney(row.potentialCentsPerYear, currency)}/yr
                  </strong>
                  <span>
                    buying at{' '}
                    {row.best.source === 'area'
                      ? 'the area price'
                      : row.best.source}
                  </span>
                </>
              ) : (
                <strong>
                  {row.quantityLabel === 'not enough history yet'
                    ? 'building history'
                    : 'best price already'}
                </strong>
              )}
            </div>
            <div className="rr-store-row__strip">
              <PriceStrip
                row={row}
                currency={currency}
                colorOf={colorOf}
                width={stripWidth}
                labelSize={scaledFonts.xAxisTick}
              />
            </div>
            {row.quantityLabel !== 'not enough history yet' && (
              <div className="rr-store-row__labels">
                <span>{row.quantityLabel}</span>
              </div>
            )}
          </div>
        ))}
      </div>
    );
  };

  const summary = data?.summary;

  return (
    <ChartLayout
      legendHeader={legendHeader}
      isLoading={isLoading}
      isEmpty={!isLoading && !error && (!data || data.rows.length === 0)}
      emptyMessage="Buy the same products at two stores (or share receipts for area prices) and the comparison shows up here."
      chart={renderRows}
      chartStyle={{ overflow: 'visible' }}
      legend={
        <div className="rr-panel" data-testid="stores-legend">
          {error && (
            <p className="rr-basis" data-testid="stores-error">
              We could not load this report.{' '}
              <button type="button" className="rr-retry" onClick={reload}>
                Try again
              </button>
            </p>
          )}
          {summary && summary.state === 'ready' && (
            <ReportStat
              label="Potential savings"
              testId="stores-potential"
              value={
                summary.potentialCentsPerYear > 0 ? (
                  `${formatMoney(summary.potentialCentsPerYear, currency)}/yr`
                ) : data?.rows.some(
                    (r) => r.quantityLabel !== 'not enough history yet',
                  ) ? (
                  // Estimates ran and found nothing to save.
                  <span>You already buy at your best prices</span>
                ) : (
                  // No product has enough observed history to estimate yet:
                  // say so instead of claiming the user is optimized.
                  <span>Building purchase history</span>
                )
              }
              quiet={summary.potentialCentsPerYear === 0}
              sub={
                summary.potentialCentsPerYear > 0
                  ? `across ${summary.productsCompared} compared product${
                      summary.productsCompared === 1 ? '' : 's'
                    }, at your usual quantities`
                  : undefined
              }
            />
          )}
          {summary?.mostShopped && (
            <ReportStat
              label="Most shopped"
              value={summary.mostShopped}
              quiet
              sub={`over the last ${summary.monthsObserved} month${
                summary.monthsObserved === 1 ? '' : 's'
              }`}
            />
          )}
          {data && data.communityStatus === 'on' && (
            <p className="rr-basis" data-testid="stores-community-note">
              Area prices are anonymous medians from 20 or more shoppers near
              you.
            </p>
          )}
          <p className="rr-basis">
            Prices are your own medians per product over the last 12 months; a
            store needs 2 or more purchases of a product to be compared.
          </p>
          {data && <BasisNote window={data.window} />}
        </div>
      }
    />
  );
};

export default StoresReport;
