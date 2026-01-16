import React, { useEffect, useRef, useState, useMemo } from 'react';
import { select } from 'd3-selection';
import { hierarchy, partition } from 'd3-hierarchy';
import { arc } from 'd3-shape';
import { scaleOrdinal } from 'd3-scale';
import { quantize } from 'd3-interpolate';
import { interpolateRainbow } from 'd3-scale-chromatic';
import type { HierarchyNode, HierarchyRectangularNode } from 'd3-hierarchy';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import ChartLayout from './ChartLayout';

interface SunburstNode {
  id: string;
  name: string;
  value?: number;
  children?: SunburstNode[];
  color?: string;
}

interface D3SunburstChartProps {
  data: SunburstNode;
  onSegmentClick?: (node: SunburstNode) => void;
  formatValue?: (value: number) => string;
  showLegend?: boolean;
  legendTitle?: string;
  /** Optional value to display on the right side of the legend title (uses space-between layout) */
  legendValue?: string;
  isLoading?: boolean;
  isEmpty?: boolean;
  emptyMessage?: string;
  /** Additional styles for the chart wrapper div */
  chartStyle?: React.CSSProperties;
  /** Header content rendered at top of legend area (desktop only) */
  legendHeader?: React.ReactNode;
}

// Convert HierarchyNode to TreeLegendItem
const hierarchyToTreeLegendItem = (
  node: HierarchyNode<SunburstNode>,
): TreeLegendItem => {
  return {
    id: node.data.id,
    name: node.data.name,
    value: node.value || 0,
    color: node.data.color || '#999',
    children: node.children?.map(hierarchyToTreeLegendItem),
  };
};

const D3SunburstChart: React.FC<D3SunburstChartProps> = ({
  data,
  onSegmentClick,
  formatValue = (v) => v.toString(),
  showLegend = true,
  legendTitle,
  legendValue,
  isLoading = false,
  isEmpty = false,
  emptyMessage,
  chartStyle,
  legendHeader,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rootRef = useRef<any>(null);
  const dimensionsRef = useRef({ width: 0, height: 0 });
  const [dimensionsKey, setDimensionsKey] = useState(0);
  const [partitionedData, setPartitionedData] =
    useState<HierarchyNode<SunburstNode> | null>(null);
  const [pathSelection, setPathSelection] = useState<any>(null);
  const [centerNameSelection, setCenterNameSelection] = useState<any>(null);
  const [centerValueSelection, setCenterValueSelection] = useState<any>(null);
  const [centerPercentageSelection, setCenterPercentageSelection] =
    useState<any>(null);
  const [hoveredLegendItem, setHoveredLegendItem] =
    useState<TreeLegendItem | null>(null);

  const { isMobile } = useApp();

  // Convert partitioned data to TreeLegendItem format for the legend
  const legendItems = useMemo<TreeLegendItem[]>(() => {
    if (!partitionedData || !partitionedData.children) return [];
    return partitionedData.children.map(hierarchyToTreeLegendItem);
  }, [partitionedData]);

  const { fontSize } = useFontSize(); // Triggers re-render when font size changes

  // Recalculate scaled font sizes when fontSize changes
  const scaledFontSizes = useMemo(() => getScaledChartFonts(fontSize), [fontSize]);

  useEffect(() => {
    const dimensions = dimensionsRef.current;
    if (!svgRef.current || dimensions.width === 0) return;

    // Clear previous content first (before data check to remove stale segments)
    select(svgRef.current).selectAll('*').remove();

    // If no data, return after clearing
    if (!data) return;

    const radius = Math.min(dimensions.width, dimensions.height) / 2;

    // Create SVG
    const svg = select(svgRef.current)
      .attr('viewBox', `${-dimensions.width / 2} ${-dimensions.height / 2} ${dimensions.width} ${dimensions.height}`)
      .style('font', '10px sans-serif');

    // Create hierarchy from data
    const root = hierarchy(data)
      .sum((d) => d.value || 0)
      .sort((a, b) => (b.value || 0) - (a.value || 0));

    // Store root for percentage calculations
    rootRef.current = root;

    // Create partition layout
    const partitionLayout = partition<SunburstNode>().size([
      2 * Math.PI,
      radius,
    ]);
    const partitionedRoot = partitionLayout(root);

    // Store partitioned data for legend
    setPartitionedData(partitionedRoot);

    // Color scale
    const color = scaleOrdinal(
      quantize(
        interpolateRainbow,
        root.children ? root.children.length + 1 : 1,
      ),
    );

    // Arc generator with increased padding between rings
    const arcGenerator = arc<HierarchyRectangularNode<SunburstNode>>()
      .startAngle((d) => d.x0)
      .endAngle((d) => d.x1)
      .padAngle((d) => Math.min((d.x1 - d.x0) / 2, 0.005))
      .padRadius(radius / 2)
      .innerRadius((d) => d.y0 + d.depth * 3) // Add 3px gap per depth level
      .outerRadius((d) => d.y1 - 1);

    // Create arcs
    const path = svg
      .append('g')
      .selectAll('path')
      .data(
        partitionedRoot.descendants().filter((d) => {
          // Don't draw the root node
          return d.depth > 0;
        }),
      )
      .join('path')
      .attr('fill', (d) => {
        if (d.data.color) {
          return d.data.color;
        }
        // Use parent color for children
        let current = d;
        while (current.depth > 1) current = current.parent!;
        return color(current.data.name);
      })
      .attr('d', arcGenerator as any)
      .style('cursor', 'pointer');

    // Add center text group for displaying hovered segment
    const centerTextGroup = svg.append('g').attr('class', 'center-text');

    const centerName = centerTextGroup
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '-0.5em')
      .style('font-size', `${scaledFontSizes.sunburstCenterName}px`)
      .style('font-weight', '600')
      .style('fill', 'var(--ion-text-color)')
      .style('pointer-events', 'none');

    const centerValue = centerTextGroup
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '1em')
      .style('font-size', `${scaledFontSizes.sunburstCenterValue}px`)
      .style('fill', 'var(--ion-color-medium)')
      .style('pointer-events', 'none');

    const centerPercentage = centerTextGroup
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '2.5em')
      .style('font-size', `${scaledFontSizes.sunburstCenterPercentage}px`)
      .style('fill', 'var(--ion-color-medium)')
      .style('pointer-events', 'none');

    // Store selections for legend interactions
    setPathSelection(path);
    setCenterNameSelection(centerName);
    setCenterValueSelection(centerValue);
    setCenterPercentageSelection(centerPercentage);

    // Add hover interactions
    path
      .on('mouseover', (event, d) => {
        // Dim all segments except the hovered one
        path.style('opacity', (p: any) => (p === d ? 1 : 0.3));

        // Update center text with name, value, and percentage on separate lines
        const percentage = root.value
          ? (((d.value || 0) / root.value) * 100).toFixed(1)
          : '0';
        centerName.text(d.data.name);
        centerValue.text(formatValue(d.value || 0));
        centerPercentage.text(`${percentage}%`);
      })
      .on('mouseout', () => {
        // Restore all segments to full opacity
        path.style('opacity', 1);
      })
      .on('click', (_event, d) => {
        if (onSegmentClick) {
          onSegmentClick(d.data);
        }
      });

    svg.on('mouseleave', () => {
      centerName.text('');
      centerValue.text('');
      centerPercentage.text('');
    });
  }, [
    data,
    onSegmentClick,
    formatValue,
    showLegend,
    scaledFontSizes,
    dimensionsKey,
  ]);

  // Effect to handle legend item hover
  useEffect(() => {
    if (
      !pathSelection ||
      !centerNameSelection ||
      !centerValueSelection ||
      !centerPercentageSelection ||
      !partitionedData
    )
      return;

    if (hoveredLegendItem) {
      // Find the matching HierarchyNode by ID
      const findNodeById = (
        node: HierarchyNode<SunburstNode>,
        id: string,
      ): HierarchyNode<SunburstNode> | null => {
        if (node.data.id === id) return node;
        if (node.children) {
          for (const child of node.children) {
            const found = findNodeById(child, id);
            if (found) return found;
          }
        }
        return null;
      };

      const matchingNode = findNodeById(
        partitionedData,
        hoveredLegendItem.id,
      );

      if (matchingNode) {
        // Highlight the corresponding segment
        pathSelection.style('opacity', (p: any) =>
          p === matchingNode ? 1 : 0.3,
        );

        // Update center text with name, value, and percentage on separate lines
        if (rootRef.current) {
          const percentage = rootRef.current.value
            ? (
                ((matchingNode.value || 0) / rootRef.current.value) *
                100
              ).toFixed(1)
            : '0';
          centerNameSelection.text(matchingNode.data.name);
          centerValueSelection.text(formatValue(matchingNode.value || 0));
          centerPercentageSelection.text(`${percentage}%`);
        }
      }
    } else {
      // Restore
      pathSelection.style('opacity', 1);
      centerNameSelection.text('');
      centerValueSelection.text('');
      centerPercentageSelection.text('');
    }
  }, [
    hoveredLegendItem,
    pathSelection,
    centerNameSelection,
    centerValueSelection,
    centerPercentageSelection,
    partitionedData,
    formatValue,
  ]);

  // Effect to handle dimension changes from ChartLayout
  const [layoutDimensions, setLayoutDimensions] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const prevDimensions = dimensionsRef.current;
    if (prevDimensions.width !== layoutDimensions.width || prevDimensions.height !== layoutDimensions.height) {
      dimensionsRef.current = layoutDimensions;
      setDimensionsKey(prev => prev + 1);
    }
  }, [layoutDimensions]);

  // Render chart content
  const renderChartContent = (dims: { width: number; height: number }) => {
    // Update dimensions via effect hook to avoid setState during render
    if (dims.width !== layoutDimensions.width || dims.height !== layoutDimensions.height) {
      // Use setTimeout to schedule the update after render
      setTimeout(() => setLayoutDimensions(dims), 0);
    }

    return (
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          width: '100%',
          height: '100%',
        }}
      >
        <svg
          ref={svgRef}
          width={layoutDimensions.width}
          height={layoutDimensions.height}
        />
      </div>
    );
  };

  // Legend content
  const legendContent = showLegend && partitionedData ? (
    <>
      {legendTitle && (
        <div
          style={{
            fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
            fontWeight: '600',
            color: 'var(--ion-text-color)',
            padding: '0 16px 8px 16px', // Match TreeLegend's internal padding
            flexShrink: 0,
            display: legendValue ? 'flex' : undefined,
            justifyContent: legendValue ? 'space-between' : undefined,
            alignItems: legendValue ? 'center' : undefined,
          }}
        >
          {legendValue ? (
            <>
              <span>{legendTitle}</span>
              <span>{legendValue}</span>
            </>
          ) : (
            legendTitle
          )}
        </div>
      )}
      <TreeLegend
        items={legendItems}
        formatValue={formatValue}
        onItemHover={setHoveredLegendItem}
        isMobile={isMobile}
        fontSize={scaledFontSizes.summaryValue}
      />
    </>
  ) : null;

  return (
    <ChartLayout
      legendHeader={legendHeader}
      chart={renderChartContent}
      legend={legendContent}
      isLoading={isLoading}
      isEmpty={isEmpty}
      emptyMessage={emptyMessage}
      chartStyle={chartStyle}
    />
  );
};

export default D3SunburstChart;
