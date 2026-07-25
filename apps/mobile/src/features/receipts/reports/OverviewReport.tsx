/**
 * Overview report (reports rebuild): the landing report for receipts.
 * Honest headline tiles (month-to-date compared like-for-like, a floored
 * price trend, potential savings), the trailing-12-month spend bars, the
 * top price movers, and the recap launcher.
 *
 * Every number states its basis; below-floor computations show a building
 * state instead of a fabricated percentage (the old dashboard's "+9.1% from
 * 4 receipts" is exactly what this replaces).
 */

import React, { useMemo, useState } from 'react';
import { scaleBand, scaleLinear } from 'd3-scale';
import { IonButton } from '@ionic/react';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import ChartLayout from '@/features/budget-tracker/reports/components/charts/ChartLayout';
import D3Tooltip, {
  type TooltipPosition,
} from '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip';
import { useNavigation } from '@/core/hooks/useNavigation';
import { ROUTES } from '@/core/features/app/Routes';
import { useReceiptReport, fetchOverviewReport } from './useReceiptReport';
import { BasisNote, ReportStat } from './ReportPrimitives';
import {
  formatMoney,
  formatMonthKey,
  formatPct,
  formatRate,
} from './reportFormat';
import './receipt-reports.scss';

interface OverviewReportProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
}

const OverviewReport: React.FC<OverviewReportProps> = ({
  budgetId,
  currency,
  legendHeader,
}) => {
  const { fontSize } = useFontSize();
  const scaledFonts = useMemo(() => getScaledChartFonts(), [fontSize]);
  const { data, isLoading, error, reload } = useReceiptReport(
    budgetId,
    fetchOverviewReport,
  );
  const [tooltip, setTooltip] = useState<{
    visible: boolean;
    position: TooltipPosition;
    label: string;
  }>({ visible: false, position: { x: 0, y: 0 }, label: '' });
  const { navigate } = useNavigation();

  const renderChart = (dimensions: { width: number; height: number }) => {
    if (!data || data.months.length === 0) return null;
    const margin = { top: 12, right: 8, bottom: 28, left: 56 };
    const innerW = Math.max(dimensions.width - margin.left - margin.right, 10);
    const innerH = Math.max(dimensions.height - margin.top - margin.bottom, 10);
    const months = data.months;
    const x = scaleBand<string>()
      .domain(months.map((m) => m.month))
      .range([0, innerW])
      .paddingInner(0.3)
      .paddingOuter(0.1);
    const y = scaleLinear()
      .domain([0, Math.max(...months.map((m) => m.totalCents), 1)])
      .nice()
      .range([innerH, 0]);
    const barW = Math.min(x.bandwidth(), 44);
    const labelEvery = Math.max(1, Math.ceil(months.length / (innerW / 64)));
    return (
      <>
        <svg
          width={dimensions.width}
          height={dimensions.height}
          role="img"
          aria-label="Receipt spending by month"
        >
          <g transform={`translate(${margin.left},${margin.top})`}>
            {y.ticks(4).map((t) => (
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
            {months.map((m) => (
              <g key={m.month}>
                <rect
                  x={(x(m.month) ?? 0) + (x.bandwidth() - barW) / 2}
                  y={y(m.totalCents)}
                  width={barW}
                  height={Math.max(innerH - y(m.totalCents), 1)}
                  rx={4}
                  fill="var(--ion-color-primary)"
                  opacity={m.month === data.thisMonth.month ? 1 : 0.55}
                  onMouseEnter={(event) => {
                    const svg = (event.currentTarget as SVGRectElement)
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
                      label: `${formatMonthKey(m.month)}: ${formatMoney(
                        m.totalCents,
                        currency,
                      )} (${m.receipts} receipt${m.receipts === 1 ? '' : 's'})`,
                    });
                  }}
                  onMouseLeave={() =>
                    setTooltip({
                      visible: false,
                      position: { x: 0, y: 0 },
                      label: '',
                    })
                  }
                />
                {months.indexOf(m) % labelEvery === 0 && (
                  <text
                    x={(x(m.month) ?? 0) + x.bandwidth() / 2}
                    y={innerH + 18}
                    textAnchor="middle"
                    fontSize={scaledFonts.xAxisTick}
                    fill="var(--ion-color-medium)"
                  >
                    {formatMonthKey(m.month)}
                  </text>
                )}
              </g>
            ))}
          </g>
        </svg>
        <D3Tooltip
          visible={tooltip.visible}
          position={tooltip.position}
          containerWidth={dimensions.width}
          containerHeight={dimensions.height}
        >
          <div style={{ fontSize: `${scaledFonts.tooltip}px` }}>
            {tooltip.label}
          </div>
        </D3Tooltip>
      </>
    );
  };

  const delta = data?.thisMonth.deltaPct ?? null;
  const deltaClass =
    delta === null
      ? 'rr-stat__delta--flat'
      : delta > 0
        ? 'rr-stat__delta--up'
        : 'rr-stat__delta--down';

  return (
    <ChartLayout
      legendHeader={legendHeader}
      isLoading={isLoading}
      isEmpty={!isLoading && !error && (!data || data.window.receipts === 0)}
      emptyMessage="Scan your first receipt and your grocery overview shows up here."
      chart={renderChart}
      legend={
        <div className="rr-panel" data-testid="overview-legend">
          {error && (
            <p className="rr-basis" data-testid="overview-error">
              We could not load this report.{' '}
              <button type="button" className="rr-retry" onClick={reload}>
                Try again
              </button>
            </p>
          )}
          {data && (
            <div className="rr-stat-grid">
              <ReportStat
                label="This month"
                testId="overview-this-month"
                value={formatMoney(data.thisMonth.totalCents, currency)}
                sub={
                  data.thisMonth.deltaPct !== null ? (
                    <span className={`rr-stat__delta ${deltaClass}`}>
                      {formatPct(data.thisMonth.deltaPct)} vs this time last
                      month
                    </span>
                  ) : (
                    `${data.thisMonth.receipts} receipt${
                      data.thisMonth.receipts === 1 ? '' : 's'
                    } so far`
                  )
                }
              />
              <ReportStat
                label="Price trend"
                testId="overview-price-trend"
                quiet={data.priceTrend.state !== 'ready'}
                value={
                  data.priceTrend.state === 'ready' &&
                  data.priceTrend.pct !== null
                    ? formatPct(data.priceTrend.pct)
                    : data.priceTrend.state === 'building'
                      ? 'Building'
                      : 'No data yet'
                }
                sub={
                  data.priceTrend.state === 'ready'
                    ? data.priceTrend.label
                    : data.priceTrend.state === 'building'
                      ? data.priceTrend.label
                      : undefined
                }
              />
              <ReportStat
                label="Potential savings"
                testId="overview-savings"
                quiet={data.potentialSavings.state !== 'ready'}
                value={
                  data.potentialSavings.state === 'ready' &&
                  data.potentialSavings.centsPerYear !== null
                    ? data.potentialSavings.centsPerYear > 0
                      ? `${formatMoney(
                          data.potentialSavings.centsPerYear,
                          currency,
                        )}/yr`
                      : 'At your best prices'
                    : 'Building'
                }
                sub={
                  data.potentialSavings.products > 0
                    ? `see Stores & Savings for the breakdown`
                    : undefined
                }
              />
              <ReportStat
                label="Receipts"
                testId="overview-receipts"
                value={String(data.window.receipts)}
                sub="feeding these reports"
              />
            </div>
          )}
          {data && data.movers.length > 0 && (
            <ul className="rr-rows" data-testid="overview-movers">
              {data.movers.map((m) => (
                <li key={m.prod} className="rr-row">
                  <span className="rr-row__name">{m.name}</span>
                  <span className="rr-row__sub">
                    {formatRate(m.rate, currency, m.displayUnit)}
                  </span>
                  <span
                    className={`rr-row__pct ${
                      Math.abs(m.pct) < 0.05
                        ? 'rr-row__pct--muted'
                        : m.pct > 0
                          ? 'rr-row__pct--up'
                          : 'rr-row__pct--down'
                    }`}
                  >
                    {formatPct(m.pct)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="rr-recap" data-testid="overview-recap">
            <div className="rr-recap__copy">
              <strong>Recaps</strong>
              <span>Shareable month and year summaries of your receipts</span>
            </div>
            <IonButton
              size="small"
              data-testid="recap-open-report"
              onClick={() =>
                navigate(
                  ROUTES.BUDGET_TRACKER_REPORTS_CHART.replace(
                    ':budgetId',
                    budgetId,
                  ).replace(':chartName', 'receipt-recap'),
                )
              }
            >
              View recaps
            </IonButton>
          </div>
          {data && <BasisNote window={data.window} />}
        </div>
      }
    />
  );
};

export default OverviewReport;
