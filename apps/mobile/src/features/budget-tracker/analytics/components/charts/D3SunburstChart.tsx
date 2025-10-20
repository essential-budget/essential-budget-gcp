import React, { useEffect, useRef, useState, useMemo } from 'react';
import { select } from 'd3-selection';
import { hierarchy, partition } from 'd3-hierarchy';
import { arc } from 'd3-shape';
import { scaleOrdinal } from 'd3-scale';
import { quantize } from 'd3-interpolate';
import { interpolateRainbow } from 'd3-scale-chromatic';
import type { HierarchyNode, HierarchyRectangularNode } from 'd3-hierarchy';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts, getFontScale } from '@/core/utils/FontScaleUtils';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';

interface SunburstNode {
  name: string;
  value?: number;
  children?: SunburstNode[];
  color?: string;
}

interface D3SunburstChartProps {
  data: SunburstNode;
  width: number;
  height: number;
  onSegmentClick?: (node: SunburstNode) => void;
  formatValue?: (value: number) => string;
  showLegend?: boolean;
  legendTitle?: string;
}

// Convert HierarchyNode to TreeLegendItem
const hierarchyToTreeLegendItem = (
  node: HierarchyNode<SunburstNode>,
): TreeLegendItem => {
  return {
    name: node.data.name,
    value: node.value || 0,
    color: node.data.color || '#999',
    children: node.children?.map(hierarchyToTreeLegendItem),
  };
};

const D3SunburstChart: React.FC<D3SunburstChartProps> = ({
  data,
  width,
  height,
  onSegmentClick,
  formatValue = (v) => v.toString(),
  showLegend = true,
  legendTitle,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rootRef = useRef<any>(null);
  const [partitionedData, setPartitionedData] =
    useState<HierarchyNode<SunburstNode> | null>(null);
  const [pathSelection, setPathSelection] = useState<any>(null);
  const [centerNameSelection, setCenterNameSelection] = useState<any>(null);
  const [centerValueSelection, setCenterValueSelection] = useState<any>(null);
  const [centerPercentageSelection, setCenterPercentageSelection] =
    useState<any>(null);
  const [hoveredLegendItem, setHoveredLegendItem] =
    useState<TreeLegendItem | null>(null);
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768,
  );

  // Convert partitioned data to TreeLegendItem format for the legend
  const legendItems = useMemo<TreeLegendItem[]>(() => {
    if (!partitionedData || !partitionedData.children) return [];
    return partitionedData.children.map(hierarchyToTreeLegendItem);
  }, [partitionedData]);

  const { fontSize } = useFontSize(); // Triggers re-render when font size changes

  // Recalculate scaled font sizes when fontSize changes
  const scaledFontSizes = useMemo(() => getScaledChartFonts(), [fontSize]);

  // Calculate scaled legend width for desktop (base: 300px)
  const legendWidth = useMemo(() => {
    const scale = getFontScale();
    return Math.round(300 * scale);
  }, [fontSize]);

  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    if (!svgRef.current || !data) return;

    // Clear previous content
    select(svgRef.current).selectAll('*').remove();

    const radius = Math.min(width, height) / 2;

    // Create SVG
    const svg = select(svgRef.current)
      .attr('viewBox', `${-width / 2} ${-height / 2} ${width} ${height}`)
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
        select(event.currentTarget).style('opacity', 0.8);

        // Update center text with name, value, and percentage on separate lines
        const percentage = root.value
          ? (((d.value || 0) / root.value) * 100).toFixed(1)
          : '0';
        centerName.text(d.data.name);
        centerValue.text(formatValue(d.value || 0));
        centerPercentage.text(`${percentage}%`);
      })
      .on('mouseout', (event) => {
        select(event.currentTarget).style('opacity', 1);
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
    width,
    height,
    onSegmentClick,
    formatValue,
    showLegend,
    scaledFontSizes,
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
      // Find the matching HierarchyNode by name
      const findNodeByName = (
        node: HierarchyNode<SunburstNode>,
        name: string,
      ): HierarchyNode<SunburstNode> | null => {
        if (node.data.name === name) return node;
        if (node.children) {
          for (const child of node.children) {
            const found = findNodeByName(child, name);
            if (found) return found;
          }
        }
        return null;
      };

      const matchingNode = findNodeByName(
        partitionedData,
        hoveredLegendItem.name,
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

  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'center',
        width: '100%',
        height: '100%',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: isMobile ? 'column' : 'row',
          gap: '50px',
          alignItems: isMobile ? 'stretch' : 'center',
          justifyContent: isMobile ? 'flex-start' : 'center',
          width: isMobile ? '100%' : 'fit-content',
          flex: '1 1 auto',
          minHeight: 0,
          overflow: isMobile ? 'visible' : 'hidden',
        }}
      >
        {/* Chart Container */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            flexShrink: 0,
            flex: isMobile ? '0 0 calc(60vh - 180px)' : 'none',
            overflow: 'hidden',
          }}
        >
          <svg
            ref={svgRef}
            width={width}
            height={height}
            style={{
              maxWidth: '100%',
              maxHeight: '100%',
            }}
          />
        </div>
        {/* Legend Container */}
        {showLegend && partitionedData && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: isMobile ? '100%' : `${legendWidth}px`,
              height: isMobile ? 'auto' : `${height}px`,
              flex: 'none',
              flexShrink: 0,
            }}
          >
            {legendTitle && (
              <div
                style={{
                  fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
                  fontWeight: '600',
                  color: 'var(--ion-text-color)',
                  paddingLeft: '4px',
                  marginBottom: '8px',
                  flexShrink: 0,
                }}
              >
                {legendTitle}
              </div>
            )}
            <div
              style={{
                overflowY: 'auto',
                flex: 1,
                minHeight: 0,
              }}
            >
              <TreeLegend
                items={legendItems}
                formatValue={formatValue}
                onItemHover={setHoveredLegendItem}
                isMobile={isMobile}
                fontSize={scaledFontSizes.summaryValue}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default D3SunburstChart;
