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

// Recursive legend item component
const LegendItem: React.FC<{
  node: HierarchyNode<SunburstNode>;
  formatValue: (value: number) => string;
  onHover: (node: HierarchyNode<SunburstNode> | null) => void;
  onClick?: (node: SunburstNode) => void;
  level: number;
  isMobile: boolean;
  fontSize: number;
}> = ({ node, formatValue, onHover, onClick, level, isMobile, fontSize }) => {
  const [isExpanded, setIsExpanded] = useState(!isMobile); // Collapse on mobile, expand on desktop
  const hasChildren = node.children && node.children.length > 0;

  return (
    <div style={{ marginLeft: level > 0 ? '20px' : '0' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          marginBottom: '2px',
          padding: '6px 4px',
          borderRadius: '4px',
          transition: 'background-color 0.2s',
        }}
        onMouseEnter={() => onHover(node)}
        onMouseOver={(e) => {
          e.currentTarget.style.backgroundColor = 'var(--ion-color-light)';
        }}
        onMouseOut={(e) => {
          e.currentTarget.style.backgroundColor = 'transparent';
        }}
      >
        {/* Expand/collapse icon */}
        {hasChildren && (
          <div
            style={{
              width: '16px',
              height: '16px',
              marginRight: '4px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '12px',
              color: 'var(--ion-color-medium)',
              cursor: 'pointer',
              // Larger touch target on mobile without changing visual size
              padding: '8px 6px', // Horizontal padding extends touch area left/right
              margin: '-8px 0', // Negative vertical margin to offset padding
            }}
            onClick={(e) => {
              e.stopPropagation();
              setIsExpanded(!isExpanded);
            }}
          >
            {isExpanded ? '▼' : '▶'}
          </div>
        )}

        {/* Color box */}
        <div
          style={{
            width: '14px',
            height: '14px',
            backgroundColor: node.data.color || '#999',
            borderRadius: '3px',
            marginRight: '8px',
            marginLeft: hasChildren ? '4px' : '20px',
            flexShrink: 0,
          }}
        />

        {/* Name */}
        <div
          style={{
            fontSize: `${fontSize}px`,
            fontWeight: level === 0 ? '600' : '400',
            color: 'var(--ion-text-color)',
            flex: 1,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            marginRight: '8px',
          }}
        >
          {node.data.name}
        </div>

        {/* Value */}
        <div
          style={{
            fontSize: `${fontSize}px`,
            color: 'var(--ion-color-medium)',
            fontWeight: '500',
            flexShrink: 0,
          }}
        >
          {formatValue(node.value || 0)}
        </div>
      </div>

      {/* Children */}
      {hasChildren && isExpanded && (
        <div>
          {node.children!.map((child, index) => (
            <LegendItem
              key={index}
              node={child}
              formatValue={formatValue}
              onHover={onHover}
              onClick={onClick}
              level={level + 1}
              isMobile={isMobile}
              fontSize={fontSize}
            />
          ))}
        </div>
      )}
    </div>
  );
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
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768,
  );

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
  }, [data, width, height, onSegmentClick, formatValue, showLegend, scaledFontSizes]);

  // Handler for legend hover
  const handleLegendHover = (node: HierarchyNode<SunburstNode> | null) => {
    if (
      !pathSelection ||
      !centerNameSelection ||
      !centerValueSelection ||
      !centerPercentageSelection
    )
      return;

    if (node) {
      // Highlight the corresponding segment
      pathSelection.style('opacity', (p: any) => (p === node ? 1 : 0.3));

      // Update center text with name, value, and percentage on separate lines
      if (rootRef.current) {
        const percentage = rootRef.current.value
          ? (((node.value || 0) / rootRef.current.value) * 100).toFixed(1)
          : '0';
        centerNameSelection.text(node.data.name);
        centerValueSelection.text(formatValue(node.value || 0));
        centerPercentageSelection.text(`${percentage}%`);
      }
    } else {
      // Restore
      pathSelection.style('opacity', 1);
      centerNameSelection.text('');
      centerValueSelection.text('');
      centerPercentageSelection.text('');
    }
  };

  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'center',
        width: '100%',
        padding: isMobile ? '0 16px' : '0',
      }}
    >
      <div
        style={{
          display: 'flex',
          flexDirection: isMobile ? 'column' : 'row',
          gap: '20px',
          alignItems: isMobile ? 'stretch' : 'center',
          width: 'fit-content',
        }}
      >
        <div
          style={{ display: 'flex', justifyContent: 'center', flexShrink: 0 }}
        >
          <svg ref={svgRef} width={width} height={height} />
        </div>
        {showLegend && partitionedData && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              width: isMobile ? '100%' : `${legendWidth}px`,
              height: isMobile ? 'auto' : `${height}px`,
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
                padding: '12px',
                backgroundColor: 'var(--ion-color-light-tint)',
                borderRadius: '8px',
                overflowY: 'auto',
                flex: 1,
                minHeight: 0,
              }}
              onMouseLeave={() => handleLegendHover(null)}
            >
              {partitionedData.children?.map((child, index) => (
                <LegendItem
                  key={index}
                  node={child}
                  formatValue={formatValue}
                  onHover={handleLegendHover}
                  onClick={onSegmentClick}
                  level={0}
                  isMobile={isMobile}
                  fontSize={scaledFontSizes.summaryValue}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default D3SunburstChart;
