/**
 * Area Prices report (the community report). Every product with published,
 * k-anonymized prices in the viewer's area, browsable by geo level (ZIP,
 * city, state, national via the toolbar gear), with the area's price change
 * over the published window and the viewer's own typical price beside it.
 *
 * This is the surface a LOW-RECEIPT user relies on: area prices exist for
 * products they have never bought, so they can plan shopping and see local
 * price changes before they have history of their own. The decision-8
 * data-for-data gate applies: the report renders its incentive banner
 * (off / relock / noarea / building) instead of pooled data until the
 * viewer shares and contributes.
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
import { scaleLinear, scaleTime } from 'd3-scale';
import { line as d3Line, area as d3Area, curveStepAfter } from 'd3-shape';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import ChartLayout from '@/features/budget-tracker/reports/components/charts/ChartLayout';
import type {
  CommunityGeoLevel,
  ReceiptAreaReport,
  ReceiptAreaSeries,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../services/ReceiptApiService';
import { useThemeSeriesColors } from './useThemeSeriesColors';
import { CommunityBanner, ReportNote, ReportStat } from './ReportPrimitives';
import { formatRate, formatPct, formatDayKey } from './reportFormat';
import './receipt-reports.scss';

interface AreaReportProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
  /** Registers the toolbar gear handler (chart settings modal pattern). */
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
}

const dateMs = (d: string) => Date.parse(`${d}T12:00:00Z`);

const LEVEL_OPTIONS: Array<{ level: CommunityGeoLevel; label: string }> = [
  { level: 'N', label: 'Country' },
  { level: 'S', label: 'State' },
  { level: 'C', label: 'City' },
  { level: 'P', label: 'ZIP code' },
];

/** "ZIP 83702" / "Boise" / "Idaho"-style label for the served level. */
export function areaLevelLabel(
  level: CommunityGeoLevel,
  area: ReceiptAreaReport['area'],
): string {
  if (level === 'P')
    return area?.postal ? `ZIP ${area.postal}` : 'your ZIP code';
  if (level === 'C') return area?.city ?? 'your city';
  if (level === 'S') return area?.state ?? 'your state';
  return 'the country';
}

const AreaReport: React.FC<AreaReportProps> = ({
  budgetId,
  currency,
  legendHeader,
  onToolbarSettingsClick,
}) => {
  const { colors: seriesColors } = useThemeSeriesColors();
  const { fontSize } = useFontSize();
  const scaledFonts = useMemo(() => getScaledChartFonts(), [fontSize]);

  const [geo, setGeo] = useState<CommunityGeoLevel | undefined>(undefined);
  const [data, setData] = useState<ReceiptAreaReport | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(false);
  const [selectedProd, setSelectedProd] = useState<string | null>(null);
  const [series, setSeries] = useState<ReceiptAreaSeries | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const reqId = useRef(0);
  const seriesReq = useRef(0);

  useEffect(() => {
    onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));
    return () => onToolbarSettingsClick?.(() => null);
  }, [onToolbarSettingsClick]);

  // Area data changes on the nightly pipeline cadence, not on receipt
  // events, so a plain fetch per (budget, level) is the right shape.
  useEffect(() => {
    const id = ++reqId.current;
    setIsLoading(true);
    setError(false);
    receiptApiService
      .getAreaReport(budgetId, geo)
      .then((report) => {
        if (id !== reqId.current) return;
        setData(report);
        setIsLoading(false);
      })
      .catch(() => {
        if (id !== reqId.current) return;
        setError(true);
        setIsLoading(false);
      });
  }, [budgetId, geo, reloadTick]);

  const products = data?.products ?? [];
  const effectiveProd =
    selectedProd && products.some((p) => p.prod === selectedProd)
      ? selectedProd
      : (products[0]?.prod ?? null);

  useEffect(() => {
    if (!effectiveProd || data?.communityStatus !== 'on') {
      setSeries(null);
      return;
    }
    const id = ++seriesReq.current;
    receiptApiService
      .getAreaSeries(budgetId, effectiveProd, data.level ?? undefined)
      .then((s) => {
        if (id === seriesReq.current) setSeries(s);
      })
      .catch(() => {
        if (id === seriesReq.current) setSeries(null);
      });
  }, [budgetId, effectiveProd, data]);

  const renderChart = (dimensions: { width: number; height: number }) => {
    if (!data) return null;
    if (data.communityStatus !== 'on') {
      return (
        <ReportNote>
          <CommunityBanner
            status={data.communityStatus}
            progressPct={data.communityProgressPct}
          />
        </ReportNote>
      );
    }
    if (!series || series.weeks.length === 0) return null;

    const margin = { top: 12, right: 12, bottom: 30, left: 56 };
    const innerW = Math.max(dimensions.width - margin.left - margin.right, 10);
    const innerH = Math.max(dimensions.height - margin.top - margin.bottom, 10);
    const weeks = series.weeks;
    const times = weeks.map((w) => dateMs(w.week));
    const rates = weeks.flatMap((w) =>
      [w.median, w.p25 ?? w.median, w.p75 ?? w.median].filter(
        (v): v is number => v !== null,
      ),
    );
    if (series.yourTypical !== null) rates.push(series.yourTypical);
    const minRate = Math.min(...rates);
    const maxRate = Math.max(...rates);
    const pad = Math.max((maxRate - minRate) * 0.15, maxRate * 0.05, 1);
    const x = scaleTime()
      .domain([new Date(Math.min(...times)), new Date(Math.max(...times))])
      .range([0, innerW]);
    const y = scaleLinear()
      .domain([Math.max(minRate - pad, 0), maxRate + pad])
      .nice()
      .range([innerH, 0]);
    const band = d3Area<(typeof weeks)[number]>()
      .x((w) => x(dateMs(w.week)))
      .y0((w) => y(w.p25 ?? w.median))
      .y1((w) => y(w.p75 ?? w.median))
      .curve(curveStepAfter);
    const medianLine = d3Line<(typeof weeks)[number]>()
      .x((w) => x(dateMs(w.week)))
      .y((w) => y(w.median))
      .curve(curveStepAfter);
    const ticksY = y.ticks(4);
    const ticksX = x.ticks(Math.max(3, Math.min(6, Math.floor(innerW / 90))));

    return (
      <svg
        width={dimensions.width}
        height={dimensions.height}
        role="img"
        aria-label={`${series.name} area price over time`}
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
                fontSize={scaledFonts.yAxisTick}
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
          <path
            d={band(weeks) ?? undefined}
            fill={seriesColors[0]}
            opacity={0.14}
            data-testid="area-band"
          />
          <path
            d={medianLine(weeks) ?? undefined}
            fill="none"
            stroke={seriesColors[0]}
            strokeWidth={2}
            data-testid="area-median-line"
          />
          {series.yourTypical !== null && (
            <g data-testid="area-your-line">
              <line
                x1={0}
                x2={innerW}
                y1={y(series.yourTypical)}
                y2={y(series.yourTypical)}
                stroke="var(--ion-color-medium)"
                strokeWidth={2}
                strokeDasharray="5 4"
              />
              <text
                x={innerW}
                y={y(series.yourTypical) - 6}
                textAnchor="end"
                fontSize={scaledFonts.xAxisTick}
                fill="var(--ion-color-medium)"
              >
                you pay{' '}
                {formatRate(series.yourTypical, currency, series.displayUnit)}
              </text>
            </g>
          )}
        </g>
      </svg>
    );
  };

  const summary = data?.summary;
  const levelLabel =
    data?.level !== null && data?.level !== undefined
      ? areaLevelLabel(data.level, data.area)
      : null;

  return (
    <>
      <ChartLayout
        legendHeader={legendHeader}
        isLoading={isLoading}
        isEmpty={
          !isLoading &&
          !error &&
          data?.communityStatus === 'on' &&
          products.length === 0
        }
        emptyMessage="No area prices are published for this level yet. Try a wider level from the chart settings."
        chart={renderChart}
        legend={
          <div className="rr-panel" data-testid="area-legend">
            {error && (
              <p className="rr-basis" data-testid="area-error">
                We could not load this report.{' '}
                <button
                  type="button"
                  className="rr-link"
                  onClick={() => setReloadTick((t) => t + 1)}
                >
                  Try again
                </button>
              </p>
            )}
            {data?.communityStatus === 'on' && summary && (
              <ReportStat
                label={
                  data?.level === 'N'
                    ? 'Prices nationwide'
                    : `Prices in ${levelLabel ?? 'your area'}`
                }
                testId="area-summary"
                quiet={summary.changePct === null}
                value={
                  summary.changePct !== null
                    ? formatPct(summary.changePct)
                    : 'Building'
                }
                sub={
                  summary.changePct !== null
                    ? `median change across ${summary.products} products over the last ${summary.windowWeeks} weeks`
                    : `${summary.products} products published so far`
                }
              />
            )}
            {data?.communityStatus === 'on' && (
              <ul className="rr-rows" data-testid="area-product-list">
                {products.map((p) => (
                  <li key={p.prod}>
                    <button
                      type="button"
                      className={`rr-row rr-row--button${
                        p.prod === effectiveProd ? ' rr-row--selected' : ''
                      }`}
                      data-testid={`area-row-${p.prod}`}
                      onClick={() => setSelectedProd(p.prod)}
                    >
                      <span className="rr-row__name">
                        {p.name}
                        {p.yourTypical !== null && (
                          <span className="rr-row__own">
                            you pay{' '}
                            {formatRate(p.yourTypical, currency, p.displayUnit)}
                          </span>
                        )}
                      </span>
                      <span className="rr-row__value">
                        {formatRate(p.median, currency, p.displayUnit)}
                      </span>
                      <span
                        className={`rr-row__pct ${
                          p.changePct === null || Math.abs(p.changePct) < 0.05
                            ? 'rr-row__pct--muted'
                            : p.changePct > 0
                              ? 'rr-row__pct--up'
                              : 'rr-row__pct--down'
                        }`}
                      >
                        {p.changePct !== null ? formatPct(p.changePct) : '···'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {data?.communityStatus === 'on' && (
              <p className="rr-basis" data-testid="area-note">
                Anonymous medians from 20 or more shoppers, published weekly.
                Products you have never bought are listed too, so you can plan
                shopping before you have receipts of your own.
              </p>
            )}
            {/* No gate copy here: the CommunityBanner in the chart area is
                the single explanation of why area prices are locked. A second
                generic note contradicted it for statuses whose conditions the
                user had already met (D-046). */}
          </div>
        }
      />
      <StandardModalLayout
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        title="Chart Settings - Area Prices"
        hideSave
      >
        <IonList inset>
          <IonListHeader>Area level</IonListHeader>
          <IonRadioGroup
            value={geo ?? data?.level ?? 'N'}
            onIonChange={(e) => setGeo(e.detail.value as CommunityGeoLevel)}
          >
            {LEVEL_OPTIONS.map(({ level, label }) => {
              const available =
                data?.communityStatus !== 'on' ||
                (data?.availableLevels ?? []).includes(level);
              return (
                <IonItem key={level} lines="none" disabled={!available}>
                  <IonLabel>
                    {label}
                    {!available ? ' (still building)' : ''}
                  </IonLabel>
                  <IonRadio
                    slot="end"
                    value={level}
                    data-testid={`area-level-${level}`}
                  />
                </IonItem>
              );
            })}
          </IonRadioGroup>
        </IonList>
      </StandardModalLayout>
    </>
  );
};

export default AreaReport;
