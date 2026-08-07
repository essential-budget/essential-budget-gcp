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

type StoreShape = 'circle' | 'square' | 'triangle' | 'ring';
const STORE_SHAPES: StoreShape[] = ['circle', 'square', 'triangle', 'ring'];

export interface StoreMarkerStyle {
  color: string;
  shape: StoreShape;
}

interface StripMarker {
  key: string;
  x: number;
  label: string;
  kind: 'store' | 'best' | 'area';
  color: string;
  shape: StoreShape;
}

/**
 * One store's marker glyph, drawn identically on the strip and in its label
 * row so the two always read as the same store. Shape carries identity
 * alongside color because series colors alone cannot: the stock theme's
 * primary and secondary are both mid blues, and a custom theme's palette may
 * run just as close (or a reader may not separate hues at 10px at all).
 */
const StoreShapeGlyph: React.FC<{
  shape: StoreShape;
  color: string;
  cx: number;
  cy: number;
  r: number;
}> = ({ shape, color, cx, cy, r }) => {
  const surface = 'var(--eb-theme-surface, var(--ion-background-color))';
  switch (shape) {
    case 'square':
      return (
        <rect
          x={cx - r + 0.5}
          y={cy - r + 0.5}
          width={2 * r - 1}
          height={2 * r - 1}
          fill={color}
          stroke={surface}
          strokeWidth={1.5}
        />
      );
    case 'triangle':
      return (
        <path
          d={`M ${cx} ${cy - r - 0.5} L ${cx + r + 0.5} ${cy + r * 0.85} L ${
            cx - r - 0.5
          } ${cy + r * 0.85} Z`}
          fill={color}
          stroke={surface}
          strokeWidth={1.5}
        />
      );
    case 'ring':
      return (
        <circle
          cx={cx}
          cy={cy}
          r={r - 1}
          fill="none"
          stroke={color}
          strokeWidth={2.5}
        />
      );
    default:
      return (
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill={color}
          stroke={surface}
          strokeWidth={2}
        />
      );
  }
};

/**
 * One product's price strip: a visible price line from the row's cheapest
 * value to its priciest, with a tick for what you typically pay so the
 * header number sits on the same scale. Every marker is named in a wrapped
 * label row beneath the strip; each label leads with its marker's glyph in
 * its color, so the markers never read as meaningless slots (the 2026-07-24
 * note) while a label never has to sit at its marker's x-position, which is
 * what made long labels collide (owner feedback 2026-07-25: labels wrap
 * responsively instead of being packed by script).
 */
const PriceStrip: React.FC<{
  row: StoresRow;
  currency: string;
  styleOf: (store: string) => StoreMarkerStyle;
  width: number;
}> = ({ row, currency, styleOf, width }) => {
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
      ...styleOf(s.store),
    })),
    ...(row.areaMedian !== null
      ? [
          {
            key: 'area',
            x: scale(row.areaMedian),
            label: `Your area ${rate(row.areaMedian)}`,
            kind: 'area' as const,
            color: 'var(--ion-color-medium)',
            shape: 'circle' as StoreShape,
          },
        ]
      : []),
  ].sort((a, b) => a.x - b.x);

  return (
    <div className="rr-strip">
      <svg
        width={width}
        height={TRACK_Y * 2}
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
        {markers.map((m) => (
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
              <g data-testid="stores-store-marker" data-shape={m.shape}>
                <StoreShapeGlyph
                  shape={m.shape}
                  color={m.color}
                  cx={m.x}
                  cy={TRACK_Y}
                  r={5}
                />
              </g>
            )}
          </g>
        ))}
      </svg>
      <div className="rr-strip__labels" data-testid="strip-labels">
        {markers.map((m) => (
          <span key={m.key} className="rr-strip__label">
            <svg width={14} height={14} aria-hidden="true">
              {m.kind === 'area' ? (
                <rect
                  x={3.5}
                  y={3.5}
                  width={7}
                  height={7}
                  transform="rotate(45 7 7)"
                  fill="none"
                  stroke="var(--ion-color-medium)"
                  strokeWidth={2}
                />
              ) : m.kind === 'best' ? (
                <path
                  d={starPath(6.5, 2.8)}
                  transform="translate(7 7)"
                  fill={m.color}
                />
              ) : (
                <StoreShapeGlyph
                  shape={m.shape}
                  color={m.color}
                  cx={7}
                  cy={7}
                  r={4.5}
                />
              )}
            </svg>
            {m.label}
          </span>
        ))}
      </div>
    </div>
  );
};

/** Names the strip glyphs; without it the ring and diamond are guesswork. */
const MarkerKey: React.FC<{ showArea: boolean }> = ({ showArea }) => (
  <div className="rr-marker-key" data-testid="stores-marker-key">
    <span className="rr-marker-key__item">
      <svg width={34} height={16} aria-hidden="true">
        <circle cx={6} cy={8} r={4} fill="var(--ion-color-medium)" />
        <rect
          x={13.5}
          y={4.5}
          width={7}
          height={7}
          fill="var(--ion-color-medium)"
        />
        <path d="M 28 3.5 L 32 12 L 24 12 Z" fill="var(--ion-color-medium)" />
      </svg>
      a store&apos;s typical price (each store keeps its shape and color)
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
  const { data, isLoading, error, reload } = useReceiptReport(
    budgetId,
    fetchStoresReport,
  );

  // Fixed store order: most-shopped first; color AND shape follow the
  // store, because two theme series colors can sit too close to tell apart
  // at marker size (the stock palette's primary and secondary are both mid
  // blues; a custom theme's palette can collide the same way).
  const styleOf = useMemo(() => {
    const m = new Map<string, StoreMarkerStyle>();
    (data?.stores ?? []).forEach((store, i) => {
      m.set(store, {
        color: seriesColors[i % seriesColors.length],
        shape: STORE_SHAPES[i % STORE_SHAPES.length],
      });
    });
    return (store: string): StoreMarkerStyle =>
      m.get(store) ?? { color: disabledColor, shape: 'circle' };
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
                styleOf={styleOf}
                width={stripWidth}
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
              <button type="button" className="rr-link" onClick={reload}>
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
