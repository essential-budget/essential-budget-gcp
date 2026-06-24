/**
 * Community chart 2: Savings Finder (Plan 2.5 correction).
 *
 * One bubble per product you rebuy: x = how far your typical price sits from the
 * area median (right = you pay more), y + size = how much you spend on it per
 * year. The top-right cluster (you overpay AND spend a lot) is where to look
 * first and gets labeled; tapping a bubble opens that product over time
 * (chart 1). Geo-selectable. Built on ChartLayout.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { select } from 'd3-selection';
import { scaleLinear, scaleSqrt } from 'd3-scale';
import 'd3-transition';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import type {
  CommunityComparisonItem,
  CommunityGeoLevel,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useReceiptSharing } from '../../useReceiptSharing';
import { useCommunityPrices } from '../../useCommunityPrices';
import { resolveCommunityGate } from '../communityGate';
import { money } from '../../components/InsightCardShell';
import CommunityChartFrame from '../CommunityChartFrame';
import CommunitySettingsModal from '../CommunitySettingsModal';
import { useChartSettingsGear } from '../useChartSettingsGear';
import { useChartDimensions } from '../useChartDimensions';
import D3Tooltip, {
  type TooltipPosition,
} from '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip';

interface SavingsFinderChartProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
  /** Open chart 1 (over time) for a product the user tapped. */
  onOpenTrend?: (prod: string) => void;
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
}

const MARGIN = { top: 18, right: 20, bottom: 36, left: 56 };

function finest(levels: CommunityGeoLevel[]): CommunityGeoLevel {
  for (const l of ['P', 'C', 'S', 'N'] as CommunityGeoLevel[]) {
    if (levels.includes(l)) return l;
  }
  return 'N';
}

const SavingsFinderChart: React.FC<SavingsFinderChartProps> = ({
  budgetId,
  currency,
  legendHeader,
  onOpenTrend,
  onToolbarSettingsClick,
}) => {
  const { fontSize } = useFontSize();
  const fonts = useMemo(() => getScaledChartFonts(), [fontSize]);

  const { settings, isLoading: sharingLoading } = useReceiptSharing();
  const [geo, setGeo] = useState<CommunityGeoLevel | undefined>(undefined);
  const { data: dashboard, isLoading: communityLoading } = useCommunityPrices(
    budgetId,
    geo,
  );

  const gate = resolveCommunityGate({
    sharingLoading,
    settings,
    communityLoading,
    dashboard,
  });

  const availableLevels = dashboard?.availableLevels ?? [];
  const effectiveGeo = geo ?? dashboard?.level ?? finest(availableLevels);
  const items = useMemo(() => dashboard?.comparisons ?? [], [dashboard]);

  const svgRef = useRef<SVGSVGElement>(null);
  const hasAnimatedRef = useRef(false);
  const { dimensionsRef, dimensionsKey, onDimensions } = useChartDimensions();
  const [tooltip, setTooltip] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data: CommunityComparisonItem | null;
  }>({ visible: false, position: { x: 0, y: 0 }, data: null });

  const isEmpty = gate === 'eligible' && items.length === 0;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const sel = select(svg);
    sel.selectAll('*').remove();
    const { width, height } = dimensionsRef.current;
    if (width <= 0 || height <= 0 || items.length === 0) return;

    const innerW = Math.max(0, width - MARGIN.left - MARGIN.right);
    const innerH = Math.max(0, height - MARGIN.top - MARGIN.bottom);
    if (innerW <= 0 || innerH <= 0) return;

    const maxAbsDelta = Math.max(10, ...items.map((d) => Math.abs(d.deltaPct)));
    const maxSpend = Math.max(...items.map((d) => d.yourAnnualSpend), 1);

    const x = scaleLinear()
      .domain([-maxAbsDelta, maxAbsDelta])
      .range([MARGIN.left, MARGIN.left + innerW]);
    const y = scaleLinear()
      .domain([0, maxSpend * 1.1])
      .range([MARGIN.top + innerH, MARGIN.top]);
    const r = scaleSqrt()
      .domain([0, maxSpend])
      .range([5, Math.max(10, Math.min(innerW, innerH) / 7)]);

    // The "fair price" line (delta = 0) splits cheaper (left) from pricier.
    sel
      .append('line')
      .attr('x1', x(0))
      .attr('x2', x(0))
      .attr('y1', MARGIN.top)
      .attr('y2', MARGIN.top + innerH)
      .attr('stroke', 'var(--ion-color-medium)')
      .attr('stroke-dasharray', '4 4')
      .attr('opacity', 0.5);

    // x-axis direction labels.
    sel
      .append('text')
      .attr('x', MARGIN.left)
      .attr('y', MARGIN.top + innerH + 24)
      .attr('fill', 'var(--ion-color-success)')
      .style('font-size', `${fonts.xAxisTick}px`)
      .text('you pay less');
    sel
      .append('text')
      .attr('x', MARGIN.left + innerW)
      .attr('y', MARGIN.top + innerH + 24)
      .attr('text-anchor', 'end')
      .attr('fill', 'var(--ion-color-danger)')
      .style('font-size', `${fonts.xAxisTick}px`)
      .text('you pay more');

    // Every bubble is labeled with its product so the chart reads on its own
    // (cheaper buys included, not just overpays); the overpay x high-spend
    // cluster (top-right) is the priority and gets bold weight.
    const spendThreshold = maxSpend * 0.45;
    const isPriority = (d: CommunityComparisonItem) =>
      d.deltaPct > 1 && d.yourAnnualSpend >= spendThreshold;

    const node = sel
      .selectAll('g.bubble')
      .data(items)
      .enter()
      .append('g')
      .attr('class', 'bubble')
      .style('cursor', onOpenTrend ? 'pointer' : 'default')
      .on('mouseenter', (event: MouseEvent, d) => {
        showTooltip(event, d);
      })
      .on('click', (event: MouseEvent, d) => {
        if (onOpenTrend) onOpenTrend(d.prod);
        else showTooltip(event, d);
      })
      .on('mouseleave', () => setTooltip((t) => ({ ...t, visible: false })));

    // Decide once whether this is the first paint, before any branch flips the
    // ref: the circle grows from 0 and the label must rise with it so it never
    // floats above an un-grown bubble.
    const animate = !hasAnimatedRef.current;

    node
      .append('circle')
      .attr('cx', (d) => x(d.deltaPct))
      .attr('cy', (d) => y(d.yourAnnualSpend))
      .attr('r', animate ? 0 : (d) => r(d.yourAnnualSpend))
      .attr('fill', (d) =>
        d.deltaPct > 0.5
          ? 'var(--ion-color-danger)'
          : d.deltaPct < -0.5
            ? 'var(--ion-color-success)'
            : 'var(--ion-color-medium)',
      )
      .attr('opacity', 0.55)
      .attr('stroke', 'var(--ion-background-color, #fff)')
      .attr('stroke-width', 1.5);

    if (animate) {
      node
        .select('circle')
        .transition()
        .duration(500)
        .delay((_d, i) => i * 25)
        .attr('r', (d) => r(d.yourAnnualSpend));
    }

    const labelY = (d: CommunityComparisonItem) =>
      Math.max(
        MARGIN.top + fonts.legend,
        y(d.yourAnnualSpend) - r(d.yourAnnualSpend) - 4,
      );

    const label = node
      .append('text')
      .attr('x', (d) => x(d.deltaPct))
      // Start at the bubble center so the label rises into its final spot as the
      // circle grows (rather than floating above an un-grown bubble). The label
      // stays fully visible throughout, so it is still readable if the rise
      // transition does not run; the final position when not animating is labelY.
      .attr('y', (d) => (animate ? y(d.yourAnnualSpend) : labelY(d)))
      .attr('text-anchor', 'middle')
      .attr('fill', 'var(--ion-text-color)')
      .style('font-size', `${fonts.legend}px`)
      .style('font-weight', (d) => (isPriority(d) ? '700' : '500'))
      .style('pointer-events', 'none')
      .style('opacity', 1)
      .text((d) => d.name);

    if (animate) {
      label
        .transition()
        .duration(500)
        .delay((_d, i) => i * 25)
        .attr('y', (d) => labelY(d));
    }

    hasAnimatedRef.current = true;

    function showTooltip(event: MouseEvent, d: CommunityComparisonItem) {
      const pt = svg!.createSVGPoint();
      pt.x = event.clientX;
      pt.y = event.clientY;
      const ctm = svg!.getScreenCTM();
      const loc = ctm ? pt.matrixTransform(ctm.inverse()) : { x: 0, y: 0 };
      setTooltip({ visible: true, position: { x: loc.x, y: loc.y }, data: d });
    }
  }, [items, dimensionsKey, fonts, onOpenTrend]);

  // Area level lives in the toolbar gear menu (not inline segments).
  const [settingsOpen, setSettingsOpen] = useChartSettingsGear(
    onToolbarSettingsClick,
    gate === 'eligible',
  );

  // Legend: products sorted most-overpaid first; tap to open the trend.
  const legendItems = [...items].sort((a, b) => b.deltaPct - a.deltaPct);
  const legend = (
    <ul className="community-legend" data-testid="community-savings-legend">
      {legendItems.map((c) => (
        <li
          key={c.prod}
          className="community-legend__row"
          data-testid={`savings-legend-${c.prod}`}
          role={onOpenTrend ? 'button' : undefined}
          onClick={onOpenTrend ? () => onOpenTrend(c.prod) : undefined}
        >
          <span className="community-legend__name">{c.name}</span>
          <span
            className={`community-legend__delta ${
              c.deltaPct > 0.5 ? 'is-up' : c.deltaPct < -0.5 ? 'is-down' : ''
            }`}
          >
            {c.deltaPct > 0 ? '+' : ''}
            {c.deltaPct.toFixed(1)}%
          </span>
          <span className="community-legend__sub">
            {money(c.yourAnnualSpend, currency)}/yr
          </span>
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <CommunityChartFrame
        gate={gate}
        dashboard={dashboard}
        legendHeader={legendHeader}
        legend={legend}
        isEmpty={isEmpty}
        emptyMessage="No products to compare at this level yet. Try a broader area."
        chart={(dims) => {
          onDimensions(dims);
          return (
            <>
              <svg
                ref={svgRef}
                width={dims.width}
                height={dims.height}
                role="img"
                aria-label="Where you overpay vs your area"
              />
              <D3Tooltip
                visible={tooltip.visible}
                position={tooltip.position}
                containerWidth={dims.width}
                containerHeight={dims.height}
              >
                {tooltip.data && (
                  <div
                    className="community-tooltip"
                    data-testid="community-tooltip"
                  >
                    <div className="community-tooltip__title">
                      {tooltip.data.name}
                    </div>
                    <div>
                      {tooltip.data.deltaPct > 0
                        ? `${tooltip.data.deltaPct.toFixed(1)}% above area`
                        : `${Math.abs(tooltip.data.deltaPct).toFixed(1)}% below area`}
                    </div>
                    <div>
                      {money(tooltip.data.yourAnnualSpend, currency)}/yr
                    </div>
                  </div>
                )}
              </D3Tooltip>
            </>
          );
        }}
      />
      <CommunitySettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        geo={effectiveGeo}
        availableLevels={availableLevels}
        onGeoChange={setGeo}
        area={dashboard?.area ?? null}
      />
    </>
  );
};

export default SavingsFinderChart;
