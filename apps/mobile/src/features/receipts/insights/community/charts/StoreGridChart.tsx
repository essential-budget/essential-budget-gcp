/**
 * Community chart 3: Store cheat-sheet (heatmap).
 *
 * Rows are the products you rebuy, columns are your stores plus an "Area"
 * column (the community median). Each cell is colored by its price RELATIVE TO
 * ITS ROW - cheapest green, priciest red - so you can scan a row and see who is
 * cheapest for that product, and the Area column shows whether your stores beat
 * the area. Built on ChartLayout; per-store prices are your own aggregates, the
 * Area column comes from the published rollups (gated).
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { select } from 'd3-selection';
import { scaleBand } from 'd3-scale';
import { interpolateHcl } from 'd3-interpolate';
import 'd3-transition';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import type {
  CommunityGeoLevel,
  StoreGridRow,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useReceiptSharing } from '../../useReceiptSharing';
import { useCommunityPrices } from '../../useCommunityPrices';
import { useStoreGrid } from '../../useStoreGrid';
import { resolveCommunityGate } from '../communityGate';
import { useReceiptChartColors } from '../useReceiptChartColors';
import { money } from '../../components/InsightCardShell';
import { truncateText } from '@/features/budget-tracker/reports/components/charts/d3/d3ChartUtils';
import CommunityChartFrame from '../CommunityChartFrame';
import CommunitySettingsModal from '../CommunitySettingsModal';
import { useChartSettingsGear } from '../useChartSettingsGear';
import { useChartDimensions } from '../useChartDimensions';
import D3Tooltip, {
  type TooltipPosition,
} from '@/features/budget-tracker/reports/components/charts/d3/D3Tooltip';

interface StoreGridChartProps {
  budgetId: string;
  currency: string;
  legendHeader?: React.ReactNode;
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
}

const AREA_COL = ' Area '; // sentinel column id (thin-spaced so it never collides with a store)
const MARGIN = { top: 64, right: 12, bottom: 8, left: 116 };

/** Finest available level for the default geo selection. */
function finest(levels: CommunityGeoLevel[]): CommunityGeoLevel {
  for (const l of ['P', 'C', 'S', 'N'] as CommunityGeoLevel[]) {
    if (levels.includes(l)) return l;
  }
  return 'N';
}

/**
 * cheapest (t=0) -> priciest (t=1), interpolated through the ACTIVE THEME's
 * success -> warning -> danger in HCL, so the heatmap follows custom themes and
 * sits at the same brightness as the rest of the charts (no off-theme HSL).
 */
function makeHeatColor(down: string, warning: string, up: string) {
  const lo = interpolateHcl(down, warning);
  const hi = interpolateHcl(warning, up);
  return (t: number): string => {
    const tt = Math.max(0, Math.min(1, t));
    return tt < 0.5 ? lo(tt * 2) : hi((tt - 0.5) * 2);
  };
}

/**
 * Readable text color for a cell fill. The heatmap follows the active theme and
 * can be light (bright yellow mid-cells, light success/warning on light themes),
 * so hardcoded white is unreadable. Parse the fill (d3 emits `rgb(r, g, b)`;
 * hex is also handled) and pick near-black or near-white by perceived luminance.
 */
function readableTextColor(fill: string): string {
  let r = 255;
  let g = 255;
  let b = 255;
  const rgb = fill.match(/rgba?\(([^)]+)\)/i);
  if (rgb) {
    const parts = rgb[1].split(',').map((p) => parseFloat(p));
    [r, g, b] = parts;
  } else {
    const hex = fill.replace('#', '');
    const full =
      hex.length === 3
        ? hex
            .split('')
            .map((c) => c + c)
            .join('')
        : hex;
    if (full.length >= 6) {
      r = parseInt(full.slice(0, 2), 16);
      g = parseInt(full.slice(2, 4), 16);
      b = parseInt(full.slice(4, 6), 16);
    }
  }
  // Perceived luminance (ITU-R BT.601). Bright cells get dark text.
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.6 ? '#1a1a1a' : '#ffffff';
}

interface CellDatum {
  prod: string;
  productName: string;
  col: string;
  value: number;
  t: number;
  isArea: boolean;
}

const StoreGridChart: React.FC<StoreGridChartProps> = ({
  budgetId,
  currency,
  legendHeader,
  onToolbarSettingsClick,
}) => {
  const { fontSize } = useFontSize();
  const fonts = useMemo(() => getScaledChartFonts(), [fontSize]);
  const themeColors = useReceiptChartColors();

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
  const { data: grid, isLoading: gridLoading } = useStoreGrid(
    budgetId,
    gate === 'eligible',
    geo,
  );

  const availableLevels = dashboard?.availableLevels ?? [];
  const effectiveGeo = geo ?? dashboard?.level ?? finest(availableLevels);

  const rows = useMemo(() => grid?.rows ?? [], [grid]);
  const cols = useMemo(() => {
    const stores = grid?.stores ?? [];
    const hasArea = rows.some((r) => r.areaMedian !== null);
    return hasArea ? [...stores, AREA_COL] : stores;
  }, [grid, rows]);

  const svgRef = useRef<SVGSVGElement>(null);
  const { dimensionsRef, dimensionsKey, onDimensions } = useChartDimensions();
  const [tooltip, setTooltip] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data: CellDatum | null;
  }>({ visible: false, position: { x: 0, y: 0 }, data: null });

  // While eligible, "empty" means no repeat products with store data yet.
  const isEmpty = gate === 'eligible' && !gridLoading && rows.length === 0;

  const valueFor = (row: StoreGridRow, col: string): number | null =>
    col === AREA_COL ? row.areaMedian : (row.byStore[col] ?? null);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const sel = select(svg);
    sel.selectAll('*').remove();
    const { width, height } = dimensionsRef.current;
    if (width <= 0 || height <= 0 || rows.length === 0 || cols.length === 0)
      return;

    const innerW = Math.max(0, width - MARGIN.left - MARGIN.right);
    const innerH = Math.max(0, height - MARGIN.top - MARGIN.bottom);
    if (innerW <= 0 || innerH <= 0) return;

    const heatColor = makeHeatColor(
      themeColors.down,
      themeColors.warning,
      themeColors.up,
    );

    const x = scaleBand<string>()
      .domain(cols)
      .range([MARGIN.left, MARGIN.left + innerW])
      .padding(0.08);
    const y = scaleBand<string>()
      .domain(rows.map((r) => r.prod))
      .range([MARGIN.top, MARGIN.top + innerH])
      .padding(0.12);

    // Per-row relative scale: cheapest cell green, priciest red.
    const cells: CellDatum[] = [];
    for (const row of rows) {
      const vals = cols
        .map((c) => valueFor(row, c))
        .filter((v): v is number => v !== null);
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      for (const col of cols) {
        const v = valueFor(row, col);
        if (v === null) continue;
        cells.push({
          prod: row.prod,
          productName: row.name,
          col,
          value: v,
          t: hi === lo ? 0 : (v - lo) / (hi - lo),
          isArea: col === AREA_COL,
        });
      }
    }

    // Column headers (store names + Area), horizontal, truncated.
    sel
      .selectAll('text.col')
      .data(cols)
      .enter()
      .append('text')
      .attr('class', 'col')
      .attr('x', (c) => (x(c) ?? 0) + x.bandwidth() / 2)
      .attr('y', MARGIN.top - 8)
      .attr('text-anchor', 'middle')
      .attr('fill', 'var(--ion-color-medium)')
      .style('font-size', `${fonts.xAxisTick}px`)
      .style('font-weight', (c) => (c === AREA_COL ? '700' : '400'))
      .text((c) => (c === AREA_COL ? 'Area' : truncateText(c, 10)));

    // Row labels (product names) on the left.
    sel
      .selectAll('text.row')
      .data(rows)
      .enter()
      .append('text')
      .attr('class', 'row')
      .attr('x', MARGIN.left - 8)
      .attr('y', (r) => (y(r.prod) ?? 0) + y.bandwidth() / 2)
      .attr('text-anchor', 'end')
      .attr('dominant-baseline', 'central')
      .attr('fill', 'var(--ion-text-color)')
      .style('font-size', `${fonts.yAxisTick}px`)
      .text((r) => truncateText(r.name, 16));

    // Cells.
    const cell = sel
      .selectAll('g.cell')
      .data(cells)
      .enter()
      .append('g')
      .attr('class', 'cell')
      .style('cursor', 'pointer')
      .on('mouseenter', (event: MouseEvent, d) => showTooltip(event, d))
      .on('click', (event: MouseEvent, d) => showTooltip(event, d))
      .on('mouseleave', () => setTooltip((t) => ({ ...t, visible: false })));

    cell
      .append('rect')
      .attr('x', (d) => x(d.col) ?? 0)
      .attr('y', (d) => y(d.prod) ?? 0)
      .attr('width', x.bandwidth())
      .attr('height', y.bandwidth())
      .attr('rx', 3)
      .attr('fill', (d) => heatColor(d.t))
      .attr('stroke', (d) =>
        d.isArea ? 'var(--ion-text-color)' : 'transparent',
      )
      .attr('stroke-dasharray', (d) => (d.isArea ? '3 2' : 'none'))
      .attr('opacity', 0.85);

    cell
      .append('text')
      .attr('x', (d) => (x(d.col) ?? 0) + x.bandwidth() / 2)
      .attr('y', (d) => (y(d.prod) ?? 0) + y.bandwidth() / 2)
      .attr('text-anchor', 'middle')
      .attr('dominant-baseline', 'central')
      // Contrast against the cell's own heatmap color so the value stays legible
      // on light themes and bright-yellow mid cells (not hardcoded white).
      .attr('fill', (d) => readableTextColor(heatColor(d.t)))
      .style('font-size', `${fonts.xAxisTick}px`)
      .style('pointer-events', 'none')
      .text((d) => money(d.value, currency));

    function showTooltip(event: MouseEvent, d: CellDatum) {
      const pt = svg!.createSVGPoint();
      pt.x = event.clientX;
      pt.y = event.clientY;
      const ctm = svg!.getScreenCTM();
      const loc = ctm ? pt.matrixTransform(ctm.inverse()) : { x: 0, y: 0 };
      setTooltip({ visible: true, position: { x: loc.x, y: loc.y }, data: d });
    }
  }, [rows, cols, dimensionsKey, fonts, currency, themeColors]);

  // Area level lives in the toolbar gear menu (not inline segments), matching
  // the other community charts. No product picker - the grid shows every row.
  const [settingsOpen, setSettingsOpen] = useChartSettingsGear(
    onToolbarSettingsClick,
    gate === 'eligible',
  );

  const legend = (
    <ul className="community-legend" data-testid="community-stores-legend">
      <li className="community-legend__note">
        Each row is one product. Green is the cheapest place to buy it, red the
        priciest. The dashed Area column is the community median.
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
        emptyMessage="Scan a few repeat products at more than one store to fill the cheat-sheet."
        chart={(dims) => {
          onDimensions(dims);
          return (
            <>
              <svg
                ref={svgRef}
                width={dims.width}
                height={dims.height}
                role="img"
                aria-label="Cheapest store per product"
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
                      {tooltip.data.productName}
                    </div>
                    <div>
                      {tooltip.data.isArea ? 'Area median' : tooltip.data.col}:{' '}
                      {money(tooltip.data.value, currency)}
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

export default StoreGridChart;
