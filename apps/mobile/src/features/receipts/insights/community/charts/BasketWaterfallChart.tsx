/**
 * Community chart 4: Basket vs area (waterfall).
 *
 * Each product you rebuy is a step: how much your typical price differs from the
 * area median, times how often you buy it, annualized to dollars per year. Steps
 * up (red) are where you pay more than the area, steps down (green) where you
 * pay less; they accumulate to a NET bar - your basket's yearly over/under vs
 * your area. Geo-selectable. Built on ChartLayout from the dashboard comparisons
 * (no extra fetch).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { select } from 'd3-selection';
import { scaleBand, scaleLinear } from 'd3-scale';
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
import { truncateText } from '@/features/budget-tracker/reports/components/charts/d3/d3ChartUtils';
import CommunityChartFrame from '../CommunityChartFrame';
import CommunitySettingsModal from '../CommunitySettingsModal';
import { useChartSettingsGear } from '../useChartSettingsGear';
import { useChartDimensions } from '../useChartDimensions';
import D3Tooltip, {
  type TooltipPosition,
} from '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip';

interface BasketWaterfallChartProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
}

const MARGIN = { top: 16, right: 14, bottom: 56, left: 56 };

function finest(levels: CommunityGeoLevel[]): CommunityGeoLevel {
  for (const l of ['P', 'C', 'S', 'N'] as CommunityGeoLevel[]) {
    if (levels.includes(l)) return l;
  }
  return 'N';
}

interface Step {
  prod: string;
  name: string;
  value: number; // annual over(+)/under(-) vs area, cents
  start: number; // running cumulative before this step
  end: number; // running cumulative after this step
  isNet: boolean;
}

/** Annualized over/under for one product: per-unit gap x annual quantity. */
function annualGap(item: CommunityComparisonItem): number {
  if (item.yourMedian <= 0) return 0;
  const annualQty = item.yourAnnualSpend / item.yourMedian;
  return Math.round((item.yourMedian - item.communityMedian) * annualQty);
}

const BasketWaterfallChart: React.FC<BasketWaterfallChartProps> = ({
  budgetId,
  currency,
  legendHeader,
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

  // Build the waterfall steps (biggest impact first) + a closing Net bar.
  const { steps, net } = useMemo(() => {
    const items = dashboard?.comparisons ?? [];
    const sized = items
      .map((i) => ({ item: i, value: annualGap(i) }))
      .filter((s) => s.value !== 0)
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
    let running = 0;
    const out: Step[] = [];
    for (const s of sized) {
      out.push({
        prod: s.item.prod,
        name: s.item.name,
        value: s.value,
        start: running,
        end: running + s.value,
        isNet: false,
      });
      running += s.value;
    }
    if (out.length > 0) {
      out.push({
        prod: '__net__',
        name: 'Net',
        value: running,
        start: 0,
        end: running,
        isNet: true,
      });
    }
    return { steps: out, net: running };
  }, [dashboard]);

  const svgRef = useRef<SVGSVGElement>(null);
  const hasAnimatedRef = useRef(false);
  const { dimensionsRef, dimensionsKey, onDimensions } = useChartDimensions();
  const [tooltip, setTooltip] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data: Step | null;
  }>({ visible: false, position: { x: 0, y: 0 }, data: null });

  const isEmpty = gate === 'eligible' && steps.length === 0;

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const sel = select(svg);
    sel.selectAll('*').remove();
    const { width, height } = dimensionsRef.current;
    if (width <= 0 || height <= 0 || steps.length === 0) return;

    const innerW = Math.max(0, width - MARGIN.left - MARGIN.right);
    const innerH = Math.max(0, height - MARGIN.top - MARGIN.bottom);
    if (innerW <= 0 || innerH <= 0) return;

    const cumulatives = steps.flatMap((s) => [s.start, s.end]);
    const lo = Math.min(0, ...cumulatives);
    const hi = Math.max(0, ...cumulatives);

    const x = scaleBand<string>()
      .domain(steps.map((s) => s.prod))
      .range([MARGIN.left, MARGIN.left + innerW])
      .padding(0.25);
    const y = scaleLinear()
      .domain([lo, hi === lo ? lo + 1 : hi])
      .nice()
      .range([MARGIN.top + innerH, MARGIN.top]);

    // Zero baseline.
    sel
      .append('line')
      .attr('x1', MARGIN.left)
      .attr('x2', MARGIN.left + innerW)
      .attr('y1', y(0))
      .attr('y2', y(0))
      .attr('stroke', 'var(--ion-color-medium)')
      .attr('opacity', 0.4);

    // y labels (min, 0, max).
    for (const v of [lo, 0, hi]) {
      sel
        .append('text')
        .attr('x', MARGIN.left - 6)
        .attr('y', y(v) + 3)
        .attr('text-anchor', 'end')
        .attr('fill', 'var(--ion-color-medium)')
        .style('font-size', `${fonts.yAxisTick}px`)
        .text(money(v, currency));
    }

    const colorFor = (s: Step) =>
      s.value > 0 ? 'var(--ion-color-danger)' : 'var(--ion-color-success)';

    const bar = sel
      .selectAll('g.step')
      .data(steps)
      .enter()
      .append('g')
      .attr('class', 'step')
      .style('cursor', 'pointer')
      .on('mouseenter', (event: MouseEvent, d) => showTooltip(event, d))
      .on('click', (event: MouseEvent, d) => showTooltip(event, d))
      .on('mouseleave', () => setTooltip((t) => ({ ...t, visible: false })));

    bar
      .append('rect')
      .attr('x', (d) => x(d.prod) ?? 0)
      .attr('width', x.bandwidth())
      .attr('y', (d) => y(Math.max(d.start, d.end)))
      .attr('height', (d) => Math.abs(y(d.start) - y(d.end)))
      .attr('rx', 2)
      .attr('fill', colorFor)
      .attr('opacity', (d) => (d.isNet ? 0.95 : 0.75));

    // Connector lines between consecutive steps (waterfall convention).
    for (let i = 0; i < steps.length - 1; i++) {
      const a = steps[i];
      const b = steps[i + 1];
      if (b.isNet) continue; // the Net bar starts from 0, not the running line
      sel
        .append('line')
        .attr('x1', (x(a.prod) ?? 0) + x.bandwidth())
        .attr('x2', x(b.prod) ?? 0)
        .attr('y1', y(a.end))
        .attr('y2', y(a.end))
        .attr('stroke', 'var(--ion-color-medium)')
        .attr('stroke-dasharray', '2 2')
        .attr('opacity', 0.5);
    }

    // x labels (product names, angled), Net emphasized.
    sel
      .selectAll('text.xlabel')
      .data(steps)
      .enter()
      .append('text')
      .attr('class', 'xlabel')
      .attr('x', (d) => (x(d.prod) ?? 0) + x.bandwidth() / 2)
      .attr('y', MARGIN.top + innerH + 14)
      .attr('text-anchor', 'end')
      .attr('transform', (d) => {
        const cx = (x(d.prod) ?? 0) + x.bandwidth() / 2;
        return `rotate(-35 ${cx} ${MARGIN.top + innerH + 14})`;
      })
      .attr('fill', 'var(--ion-color-medium)')
      .style('font-size', `${fonts.xAxisTick}px`)
      .style('font-weight', (d) => (d.isNet ? '700' : '400'))
      .text((d) => truncateText(d.name, 12));

    if (!hasAnimatedRef.current) {
      bar
        .select('rect')
        .attr('y', y(0))
        .attr('height', 0)
        .transition()
        .duration(450)
        .delay((_d, i) => i * 40)
        .attr('y', (d) => y(Math.max(d.start, d.end)))
        .attr('height', (d) => Math.abs(y(d.start) - y(d.end)));
      hasAnimatedRef.current = true;
    }

    function showTooltip(event: MouseEvent, d: Step) {
      const pt = svg!.createSVGPoint();
      pt.x = event.clientX;
      pt.y = event.clientY;
      const ctm = svg!.getScreenCTM();
      const loc = ctm ? pt.matrixTransform(ctm.inverse()) : { x: 0, y: 0 };
      setTooltip({ visible: true, position: { x: loc.x, y: loc.y }, data: d });
    }
  }, [steps, dimensionsKey, fonts, currency]);

  // Area level lives in the toolbar gear menu (not inline segments).
  const [settingsOpen, setSettingsOpen] = useChartSettingsGear(
    onToolbarSettingsClick,
    gate === 'eligible',
  );

  const netLabel =
    net > 0
      ? `About ${money(net, currency)}/year more than your area`
      : net < 0
        ? `About ${money(-net, currency)}/year less than your area`
        : 'About the same as your area';

  const legend = (
    <ul className="community-legend" data-testid="community-basket-legend">
      <li
        className={`community-legend__note ${net > 0 ? 'is-up' : net < 0 ? 'is-down' : ''}`}
        data-testid="basket-net"
      >
        {netLabel}
      </li>
      <li className="community-legend__note">
        Each bar is one product: red where you pay more than the area, green
        where you pay less, summed to the yearly Net.
      </li>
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
                aria-label="Your basket vs your area, annualized"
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
                      {tooltip.data.value > 0
                        ? `+${money(tooltip.data.value, currency)}/yr vs area`
                        : `${money(tooltip.data.value, currency)}/yr vs area`}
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

export default BasketWaterfallChart;
