/**
 * Community chart 1: "You vs your area" over time (Plan 2.5 correction).
 *
 * Your purchases of one product (dots) against the community weekly median for
 * your area (line), inside a shaded p25-p75 typical-price band; the gap between
 * your line and the median is tinted green where you pay less, red where you pay
 * more. Per product, geo-selectable (National -> ZIP). Built on ChartLayout like
 * the budget charts; the community series comes from the published rollups
 * (useCommunitySeries) and your own points from getProductDetail.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { select } from 'd3-selection';
import { scaleLinear } from 'd3-scale';
import { line, area, curveMonotoneX } from 'd3-shape';
import 'd3-transition';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import type {
  CommunityGeoLevel,
  ReceiptProductDetail,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { receiptApiService } from '../../../services/ReceiptApiService';
import { useReceiptSharing } from '../../useReceiptSharing';
import { useCommunityPrices } from '../../useCommunityPrices';
import { useCommunitySeries } from '../../useCommunitySeries';
import { resolveCommunityGate } from '../communityGate';
import { levelLabel } from '../../communityLabels';
import { money } from '../../components/InsightCardShell';
import CommunityChartFrame from '../CommunityChartFrame';
import CommunitySettingsModal from '../CommunitySettingsModal';
import { useChartSettingsGear } from '../useChartSettingsGear';
import { useChartDimensions } from '../useChartDimensions';
import D3Tooltip, {
  type TooltipPosition,
} from '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip';

interface YouVsAreaChartProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
}

const MARGIN = { top: 16, right: 16, bottom: 34, left: 52 };

/** Finest available level for the default geo selection. */
function finest(levels: CommunityGeoLevel[]): CommunityGeoLevel {
  for (const l of ['P', 'C', 'S', 'N'] as CommunityGeoLevel[]) {
    if (levels.includes(l)) return l;
  }
  return 'N';
}

/** Linear interpolation of v over sorted [t, v] pairs; null outside the range. */
function interpAt(pairs: [number, number][], t: number): number | null {
  if (pairs.length === 0) return null;
  if (t < pairs[0][0] || t > pairs[pairs.length - 1][0]) return null;
  for (let i = 1; i < pairs.length; i++) {
    const [t1, v1] = pairs[i];
    if (t <= t1) {
      const [t0, v0] = pairs[i - 1];
      if (t1 === t0) return v1;
      return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  }
  return pairs[pairs.length - 1][1];
}

interface DotDatum {
  t: number;
  price: number;
  store: string;
  date: string;
  areaMedian: number | null;
}

const YouVsAreaChart: React.FC<YouVsAreaChartProps> = ({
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
  const [product, setProduct] = useState<string | null>(null);

  // Default to the most-frequent compared product once the dashboard loads.
  useEffect(() => {
    if (!dashboard) return;
    setProduct((prev) => {
      if (prev && dashboard.comparisons.some((c) => c.prod === prev)) {
        return prev;
      }
      return dashboard.comparisons[0]?.prod ?? null;
    });
  }, [dashboard]);

  const { data: series } = useCommunitySeries(budgetId, product, geo);

  // The viewer's own purchase points for the chosen product.
  const [detail, setDetail] = useState<ReceiptProductDetail | null>(null);
  useEffect(() => {
    if (!product) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    receiptApiService
      .getProductDetail(budgetId, product)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch(() => {
        if (!cancelled) setDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [budgetId, product]);

  const gate = resolveCommunityGate({
    sharingLoading,
    settings,
    communityLoading,
    dashboard,
  });

  const availableLevels = dashboard?.availableLevels ?? [];
  const effectiveGeo = geo ?? dashboard?.level ?? finest(availableLevels);

  const svgRef = useRef<SVGSVGElement>(null);
  const hasAnimatedRef = useRef(false);
  const { dimensionsRef, dimensionsKey, onDimensions } = useChartDimensions();
  const [tooltip, setTooltip] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data: DotDatum | null;
  }>({ visible: false, position: { x: 0, y: 0 }, data: null });

  const weeks = series?.weeks ?? [];
  const points = detail?.points ?? [];
  // Defensive: a week whose date does not parse would NaN-poison the time domain.
  // Treat "no weeks with a finite date" the same as "no weeks" (empty state).
  const hasFiniteWeek = weeks.some((w) => Number.isFinite(Date.parse(w.week)));
  const isEmpty = gate === 'eligible' && !hasFiniteWeek;

  // Draw the chart whenever the data, size, geo, or font scale changes.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const sel = select(svg);
    sel.selectAll('*').remove();
    const { width, height } = dimensionsRef.current;
    if (width <= 0 || height <= 0 || weeks.length === 0) return;

    const innerW = Math.max(0, width - MARGIN.left - MARGIN.right);
    const innerH = Math.max(0, height - MARGIN.top - MARGIN.bottom);
    if (innerW <= 0 || innerH <= 0) return;

    // Drop any point whose date does not parse to a finite timestamp so a single
    // malformed date can never poison the x extents (NaN domain -> blank chart).
    const medianPts = weeks
      .map((w) => ({
        t: Date.parse(w.week),
        median: w.median,
        p25: w.p25 ?? w.median,
        p75: w.p75 ?? w.median,
      }))
      .filter((m) => Number.isFinite(m.t));
    const dots: DotDatum[] = points
      .map((p) => ({
        t: Date.parse(p.date),
        price: p.price,
        store: p.store,
        date: p.date,
        areaMedian: null,
      }))
      .filter((d) => Number.isFinite(d.t));

    // Nothing left to plot on the timeline after filtering: leave it blank (the
    // empty state renders via isEmpty).
    if (medianPts.length === 0) return;

    const ts = [...medianPts.map((m) => m.t), ...dots.map((d) => d.t)];
    const tMin = Math.min(...ts);
    const tMax = Math.max(...ts);
    const prices = [
      ...medianPts.flatMap((m) => [m.p25, m.p75, m.median]),
      ...dots.map((d) => d.price),
    ];
    const pMin = Math.min(...prices);
    const pMax = Math.max(...prices);

    const x = scaleLinear()
      .domain([tMin, tMax === tMin ? tMin + 1 : tMax])
      .range([MARGIN.left, MARGIN.left + innerW]);
    const y = scaleLinear()
      .domain([pMin, pMax === pMin ? pMin + 1 : pMax])
      .nice()
      .range([MARGIN.top + innerH, MARGIN.top]);

    const medianLinePairs: [number, number][] = medianPts.map((m) => [
      m.t,
      m.median,
    ]);

    // p25-p75 typical-price band.
    const band = area<(typeof medianPts)[number]>()
      .x((d) => x(d.t))
      .y0((d) => y(d.p25))
      .y1((d) => y(d.p75))
      .curve(curveMonotoneX);
    sel
      .append('path')
      .attr('d', band(medianPts) ?? '')
      .attr('fill', 'var(--ion-color-medium)')
      .attr('opacity', 0.16);

    // Gap tint: difference area between your line and the area median, split by
    // sign with two clip paths (green where you pay less, red where you pay
    // more). Only over your points that fall within the community series range.
    const diffPts = dots
      .map((d) => {
        const med = interpAt(medianLinePairs, d.t);
        return med === null
          ? null
          : { t: d.t, yUser: y(d.price), yMed: y(med) };
      })
      .filter(
        (d): d is { t: number; yUser: number; yMed: number } => d !== null,
      )
      .sort((a, b) => a.t - b.t);

    if (diffPts.length >= 2) {
      const defs = sel.append('defs');
      const belowId = 'comm-clip-below';
      const aboveId = 'comm-clip-above';
      const clipBelow = area<(typeof diffPts)[number]>()
        .x((d) => x(d.t))
        .y0((d) => d.yMed)
        .y1(MARGIN.top + innerH)
        .curve(curveMonotoneX);
      const clipAbove = area<(typeof diffPts)[number]>()
        .x((d) => x(d.t))
        .y0(MARGIN.top)
        .y1((d) => d.yMed)
        .curve(curveMonotoneX);
      defs
        .append('clipPath')
        .attr('id', belowId)
        .append('path')
        .attr('d', clipBelow(diffPts) ?? '');
      defs
        .append('clipPath')
        .attr('id', aboveId)
        .append('path')
        .attr('d', clipAbove(diffPts) ?? '');
      const diffArea = area<(typeof diffPts)[number]>()
        .x((d) => x(d.t))
        .y0((d) => d.yMed)
        .y1((d) => d.yUser)
        .curve(curveMonotoneX);
      const dAttr = diffArea(diffPts) ?? '';
      sel
        .append('path')
        .attr('d', dAttr)
        .attr('fill', 'var(--ion-color-success)')
        .attr('opacity', 0.22)
        .attr('clip-path', `url(#${belowId})`);
      sel
        .append('path')
        .attr('d', dAttr)
        .attr('fill', 'var(--ion-color-danger)')
        .attr('opacity', 0.22)
        .attr('clip-path', `url(#${aboveId})`);
    }

    // Community median line.
    const medianGen = line<(typeof medianPts)[number]>()
      .x((d) => x(d.t))
      .y((d) => y(d.median))
      .curve(curveMonotoneX);
    const medianPath = sel
      .append('path')
      .attr('d', medianGen(medianPts) ?? '')
      .attr('fill', 'none')
      .attr('stroke', 'var(--ion-color-medium-shade, var(--ion-color-medium))')
      .attr('stroke-width', 2);

    // y labels (min + max).
    for (const v of [pMin, pMax]) {
      sel
        .append('text')
        .attr('x', MARGIN.left - 6)
        .attr('y', y(v) + 3)
        .attr('text-anchor', 'end')
        .attr('fill', 'var(--ion-color-medium)')
        .style('font-size', `${fonts.yAxisTick}px`)
        .text(money(v, currency));
    }

    // x labels: a few week dates so the timeline reads (the band and line run
    // left-to-right over time). Tick count scales with width so it never crowds
    // on a phone; the ticks are evenly spaced including both endpoints (and
    // deduped) so adjacent weeks never overprint, and the ends anchor inward to
    // stay on-canvas.
    const weekTs = [...new Set(medianPts.map((m) => m.t))].sort(
      (a, b) => a - b,
    );
    if (weekTs.length > 0) {
      const n = weekTs.length;
      const maxTicks = Math.max(2, Math.min(4, Math.floor(innerW / 90)));
      const count = Math.min(maxTicks, n);
      const tickTs = [
        ...new Set(
          Array.from({ length: count }, (_v, k) =>
            count === 1
              ? weekTs[0]
              : weekTs[Math.round((k * (n - 1)) / (count - 1))],
          ),
        ),
      ];
      const last = weekTs[n - 1];
      const fmtDate = (t: number) =>
        new Date(t).toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
        });
      for (const t of tickTs) {
        const anchor =
          t === weekTs[0] ? 'start' : t === last ? 'end' : 'middle';
        sel
          .append('text')
          .attr('x', x(t))
          .attr('y', MARGIN.top + innerH + 16)
          .attr('text-anchor', anchor)
          .attr('fill', 'var(--ion-color-medium)')
          .style('font-size', `${fonts.xAxisTick}px`)
          .text(fmtDate(t));
      }
    }

    // Your purchase dots, colored under/over vs the area median at that date.
    sel
      .selectAll('circle.you')
      .data(dots)
      .enter()
      .append('circle')
      .attr('class', 'you')
      .attr('cx', (d) => x(d.t))
      .attr('cy', (d) => y(d.price))
      .attr('r', 4.5)
      .attr('stroke', 'var(--ion-background-color, #fff)')
      .attr('stroke-width', 1.5)
      .attr('fill', (d) => {
        const med = interpAt(medianLinePairs, d.t);
        if (med === null) return 'var(--ion-color-medium)';
        return d.price <= med
          ? 'var(--ion-color-success)'
          : 'var(--ion-color-danger)';
      })
      .style('cursor', 'pointer')
      .on('mouseenter', (event: MouseEvent, d) => {
        showTooltip(event, d);
      })
      .on('click', (event: MouseEvent, d) => {
        showTooltip(event, d);
      })
      .on('mouseleave', () => setTooltip((t) => ({ ...t, visible: false })));

    function showTooltip(event: MouseEvent, d: DotDatum) {
      const pt = svg!.createSVGPoint();
      pt.x = event.clientX;
      pt.y = event.clientY;
      const ctm = svg!.getScreenCTM();
      const loc = ctm ? pt.matrixTransform(ctm.inverse()) : { x: 0, y: 0 };
      setTooltip({
        visible: true,
        position: { x: loc.x, y: loc.y },
        data: { ...d, areaMedian: interpAt(medianLinePairs, d.t) },
      });
    }

    // Draw-on animation, once.
    if (!hasAnimatedRef.current) {
      const len = (medianPath.node() as SVGPathElement).getTotalLength();
      medianPath
        .attr('stroke-dasharray', `${len} ${len}`)
        .attr('stroke-dashoffset', len);
      requestAnimationFrame(() => {
        medianPath.transition().duration(650).attr('stroke-dashoffset', 0);
      });
      hasAnimatedRef.current = true;
    }
  }, [weeks, points, dimensionsKey, fonts, currency]);

  const productOptions = (dashboard?.comparisons ?? []).map((c) => ({
    prod: c.prod,
    name: c.name,
  }));
  const areaLabel = levelLabel(effectiveGeo, dashboard?.area ?? null);

  // Product + area level live in the toolbar gear menu (not inline segments).
  const [settingsOpen, setSettingsOpen] = useChartSettingsGear(
    onToolbarSettingsClick,
    gate === 'eligible',
  );

  const legend = (
    <ul className="community-legend" data-testid="community-trend-legend">
      <li>
        <span className="community-legend__swatch is-dot" /> Your purchases
      </li>
      <li>
        <span className="community-legend__swatch is-line" /> {areaLabel} median
      </li>
      <li>
        <span className="community-legend__swatch is-band" /> Typical range
        (25th to 75th percentile)
      </li>
      <li className="community-legend__note">
        Dots and the gap are green where you pay below the median, red above.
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
        emptyMessage={`No community prices for this product at ${areaLabel} yet. Try a broader area.`}
        chart={(dims) => {
          onDimensions(dims);
          return (
            <>
              <svg
                ref={svgRef}
                width={dims.width}
                height={dims.height}
                role="img"
                aria-label="Your price vs your area over time"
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
                      {tooltip.data.date} · {tooltip.data.store}
                    </div>
                    <div>You {money(tooltip.data.price, currency)}</div>
                    {tooltip.data.areaMedian !== null && (
                      <div>
                        {areaLabel} {money(tooltip.data.areaMedian, currency)}
                      </div>
                    )}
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
        products={productOptions}
        product={product}
        onProductChange={setProduct}
      />
    </>
  );
};

export default YouVsAreaChart;
