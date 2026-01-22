import React, { useEffect, useRef, useState, useMemo } from 'react';
import { select, Selection } from 'd3-selection';
import { hierarchy, partition } from 'd3-hierarchy';
import { arc } from 'd3-shape';
import { scaleOrdinal } from 'd3-scale';
import { quantize } from 'd3-interpolate';
import { interpolateRainbow } from 'd3-scale-chromatic';
import type { HierarchyNode, HierarchyRectangularNode } from 'd3-hierarchy';
import { checkmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import { useTheme } from '@/core/contexts/ThemeContext';
import { ItemEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import ChartLayout from './ChartLayout';

interface SunburstNode {
  id: string;
  name: string;
  value?: number;
  children?: SunburstNode[];
  color?: string;
  /** Whether this node represents data from history (resolved events) */
  fromHistory?: boolean;
  /** The type of entity this node represents */
  entityType?: 'account' | 'category' | 'subcategory' | 'item' | 'event';
  /** Reference to the underlying entity for editing */
  entity?: unknown;
}

interface D3SunburstChartProps {
  data: SunburstNode;
  onSegmentClick?: (node: SunburstNode) => void;
  /** Called when a segment is double-clicked (for editing) */
  onSegmentDoubleClick?: (node: SunburstNode) => void;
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
  /** Currently selected node ID */
  selectedNodeId?: string | null;
  /** Called when a legend item is clicked (for selection) */
  onLegendItemClick?: (item: TreeLegendItem) => void;
  /** Called when a legend item is double-clicked (for editing) */
  onLegendItemDoubleClick?: (item: TreeLegendItem) => void;
}

// Helper to find node by ID in hierarchy tree
const findNodeById = <T extends HierarchyNode<SunburstNode>>(
  node: T,
  id: string,
): T | null => {
  if (node.data.id === id) return node;
  if (node.children) {
    for (const child of node.children) {
      const found = findNodeById(child as T, id);
      if (found) return found;
    }
  }
  return null;
};

// Helper to format event date for center text display
const formatEventDate = (date: Date): string => {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
  }).format(date);
};

// D3 text selection type for center text elements
type TextSelection = Selection<SVGTextElement, unknown, null, undefined>;

// Parameters for updating center text
interface UpdateCenterTextParams {
  node: HierarchyNode<SunburstNode> | null;
  rootValue: number | undefined;
  selections: {
    eventLabel: TextSelection;
    name: TextSelection;
    value: TextSelection;
    percentage: TextSelection;
  };
  scaledFontSizes: ReturnType<typeof getScaledChartFonts>;
  formatValue: (value: number) => string;
  onStatusChange?: (status: 'paid' | 'resolved' | null) => void;
}

// Helper to update center text with node info
const updateCenterText = ({
  node,
  rootValue,
  selections,
  scaledFontSizes,
  formatValue,
  onStatusChange,
}: UpdateCenterTextParams): void => {
  const { eventLabel, name, value, percentage } = selections;

  if (node && rootValue) {
    const pct = ((node.value || 0) / rootValue) * 100;
    const percentageStr = pct.toFixed(1);

    // For events, show event name above the date
    // event.nm respects change overrides, fallback to item.nm
    if (node.data.entityType === 'event' && node.data.entity) {
      const event = node.data.entity as {
        nm?: string;
        item?: { nm?: string };
        payOn?: Date;
        sts?: string;
      };
      const eventName = event.nm || event.item?.nm || '';
      const eventDate = event.payOn ? formatEventDate(new Date(event.payOn)) : node.data.name;
      eventLabel.text(eventName);
      // Style date as secondary when showing event
      name
        .text(eventDate)
        .style('font-size', `${scaledFontSizes.sunburstCenterValue}px`)
        .style('font-weight', '500')
        .style('fill', 'var(--ion-color-medium)');

      // Notify about paid/resolved status for React overlay
      if (event.sts === ItemEventStatus.Paid) {
        onStatusChange?.('paid');
      } else if (event.sts === ItemEventStatus.Resolved) {
        onStatusChange?.('resolved');
      } else {
        onStatusChange?.(null);
      }
    } else {
      eventLabel.text('');
      onStatusChange?.(null);
      // Restore primary styling for non-events
      name
        .text(node.data.name)
        .style('font-size', `${scaledFontSizes.sunburstCenterName}px`)
        .style('font-weight', '600')
        .style('fill', 'var(--ion-text-color)');
    }
    value.text(formatValue(node.value || 0));
    percentage.text(`${percentageStr}%`);
  } else {
    eventLabel.text('');
    name.text('');
    value.text('');
    percentage.text('');
    onStatusChange?.(null);
  }
};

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
    metadata: {
      fromHistory: node.data.fromHistory,
      entityType: node.data.entityType,
      entity: node.data.entity,
    },
  };
};

const D3SunburstChart: React.FC<D3SunburstChartProps> = ({
  data,
  onSegmentClick,
  onSegmentDoubleClick,
  formatValue = (v) => v.toString(),
  showLegend = true,
  legendTitle,
  legendValue,
  isLoading = false,
  isEmpty = false,
  emptyMessage,
  chartStyle,
  legendHeader,
  selectedNodeId,
  onLegendItemClick,
  onLegendItemDoubleClick,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rootRef = useRef<any>(null);
  const dimensionsRef = useRef({ width: 0, height: 0 });
  const [dimensionsKey, setDimensionsKey] = useState(0);
  const [partitionedData, setPartitionedData] =
    useState<HierarchyNode<SunburstNode> | null>(null);
  const [pathSelection, setPathSelection] = useState<any>(null);
  const [centerEventLabelSelection, setCenterEventLabelSelection] = useState<any>(null);
  const [centerNameSelection, setCenterNameSelection] = useState<any>(null);
  const [centerValueSelection, setCenterValueSelection] = useState<any>(null);
  const [centerPercentageSelection, setCenterPercentageSelection] =
    useState<any>(null);
  const [hoveredLegendItem, setHoveredLegendItem] =
    useState<TreeLegendItem | null>(null);
  const [centerStatus, setCenterStatus] = useState<'paid' | 'resolved' | null>(null);

  const { isMobile } = useApp();
  const { isDark } = useTheme();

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

    // Arc generator with increased padding between rings (visual arcs)
    const arcGenerator = arc<HierarchyRectangularNode<SunburstNode>>()
      .startAngle((d) => d.x0)
      .endAngle((d) => d.x1)
      .padAngle((d) => Math.min((d.x1 - d.x0) / 2, 0.005))
      .padRadius(radius / 2)
      .innerRadius((d) => d.y0 + d.depth * 3) // Add 3px gap per depth level
      .outerRadius((d) => d.y1 - 1);

    // Hit area arc generator - no padding, extends to cover gaps between segments
    const hitAreaArcGenerator = arc<HierarchyRectangularNode<SunburstNode>>()
      .startAngle((d) => d.x0)
      .endAngle((d) => d.x1)
      .padAngle(0)
      .innerRadius((d) => d.y0 + d.depth * 3 - 1) // Slightly larger to cover ring gaps
      .outerRadius((d) => d.y1);

    // Create defs for patterns (stripes for history nodes)
    const defs = svg.append('defs');
    const stripePattern = defs
      .append('pattern')
      .attr('id', 'sunburst-resolved-stripes')
      .attr('patternUnits', 'userSpaceOnUse')
      .attr('width', 6)
      .attr('height', 6)
      .attr('patternTransform', 'rotate(45)');
    // Use white stripes for dark theme, dark stripes for light theme
    const stripeColor = isDark ? 'rgba(255, 255, 255, 0.4)' : 'rgba(0, 0, 0, 0.15)';
    stripePattern
      .append('rect')
      .attr('width', 2)
      .attr('height', 6)
      .attr('fill', stripeColor);

    // Create arcs group
    const arcsGroup = svg.append('g').attr('class', 'sunburst-arcs');

    // Filter function for non-root nodes
    const nonRootNodes = partitionedRoot.descendants().filter((d) => d.depth > 0);

    // Create invisible hit area paths first (underneath visual arcs)
    // These have no padding so they cover the gaps between segments
    const hitAreaPaths = arcsGroup
      .selectAll('path.arc-hit-area')
      .data(nonRootNodes)
      .join('path')
      .attr('class', 'arc-hit-area')
      .attr('data-node-id', (d) => d.data.id)
      .attr('fill', 'transparent')
      .attr('d', hitAreaArcGenerator as any)
      .style('cursor', 'pointer')
      .style('touch-action', 'manipulation');

    // Create visual arcs (on top of hit areas)
    const path = arcsGroup
      .selectAll('path.arc-fill')
      .data(nonRootNodes)
      .join('path')
      .attr('class', 'arc-fill')
      .attr('data-node-id', (d) => d.data.id)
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
      .style('pointer-events', 'none') // Visual arcs don't receive events
      .attr('opacity', (d) => {
        // Dim if there's a selection and this isn't selected
        if (selectedNodeId && d.data.id !== selectedNodeId) {
          return 0.3;
        }
        return 1;
      });

    // Add stripe overlay for history-derived (resolved) events
    arcsGroup
      .selectAll('path.arc-stripes')
      .data(
        partitionedRoot.descendants().filter((d) => d.depth > 0 && d.data.fromHistory),
      )
      .join('path')
      .attr('class', 'arc-stripes')
      .attr('fill', 'url(#sunburst-resolved-stripes)')
      .attr('d', arcGenerator as any)
      .style('pointer-events', 'none');

    // Add center text group for displaying hovered segment
    const centerTextGroup = svg.append('g').attr('class', 'center-text');

    // Event label (item name) - shown above date for events, prominent styling
    const centerEventLabel = centerTextGroup
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '-1.8em')
      .style('font-size', `${scaledFontSizes.sunburstCenterName}px`)
      .style('font-weight', '600')
      .style('fill', 'var(--ion-text-color)')
      .style('pointer-events', 'none');

    // Name (or date for events) - secondary styling when event label is shown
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
    setCenterEventLabelSelection(centerEventLabel);
    setCenterNameSelection(centerName);
    setCenterValueSelection(centerValue);
    setCenterPercentageSelection(centerPercentage);

    // Local selections object for updateCenterText calls in this effect
    const selections = {
      eventLabel: centerEventLabel,
      name: centerName,
      value: centerValue,
      percentage: centerPercentage,
    };

    // Local wrapper for updateCenterText using this effect's selections
    const updateCenter = (node: HierarchyRectangularNode<SunburstNode> | null) => {
      updateCenterText({
        node,
        rootValue: root.value,
        selections,
        scaledFontSizes,
        formatValue,
        onStatusChange: setCenterStatus,
      });
    };

    // If something is selected, show its info in the center
    if (selectedNodeId) {
      const selectedNode = findNodeById(partitionedRoot, selectedNodeId);
      updateCenter(selectedNode);
    }

    // Add hover/click interactions to hit area paths (not visual paths)
    // Hit areas have no gaps, so hovering borders still counts as hovering a segment
    hitAreaPaths
      .on('mouseover', (event, d) => {
        // Only update if nothing is selected
        if (!selectedNodeId) {
          path.style('opacity', (p: any) => (p === d ? 1 : 0.3));
          updateCenter(d);
        }
      })
      .on('mouseout', () => {
        // Only update if nothing is selected
        if (!selectedNodeId) {
          path.style('opacity', 1);
        }
      })
      .on('click', (event, d) => {
        event.stopPropagation();
        if (onSegmentClick) {
          onSegmentClick(d.data);
        }
      })
      .on('dblclick', (event, d) => {
        event.stopPropagation();
        if (onSegmentDoubleClick) {
          onSegmentDoubleClick(d.data);
        }
      })
      // iOS tap/double-tap handling
      .each(function () {
        let lastTapTime = 0;
        let singleTapTimeout: ReturnType<typeof setTimeout> | null = null;
        const DOUBLE_TAP_THRESHOLD = 300; // ms

        select(this).on('touchend', (event, d) => {
          event.preventDefault(); // Prevent iOS from firing delayed click
          event.stopPropagation();

          const currentTime = Date.now();
          const timeSinceLastTap = currentTime - lastTapTime;
          const nodeData = d as HierarchyRectangularNode<SunburstNode>;

          if (timeSinceLastTap < DOUBLE_TAP_THRESHOLD && timeSinceLastTap > 0) {
            // Double-tap detected - cancel pending single tap and fire double
            if (singleTapTimeout) {
              clearTimeout(singleTapTimeout);
              singleTapTimeout = null;
            }
            onSegmentDoubleClick?.(nodeData.data);
            lastTapTime = 0;
          } else {
            // Potential single tap - wait to see if double-tap follows
            lastTapTime = currentTime;
            singleTapTimeout = setTimeout(() => {
              onSegmentClick?.(nodeData.data);
              singleTapTimeout = null;
            }, DOUBLE_TAP_THRESHOLD);
          }
        });
      });

    svg.on('mouseleave', () => {
      // Only clear center text if nothing is selected
      if (!selectedNodeId) {
        centerEventLabel.text('');
        centerName.text('');
        centerValue.text('');
        centerPercentage.text('');
        setCenterStatus(null);
      }
    });
  }, [
    data,
    onSegmentClick,
    onSegmentDoubleClick,
    formatValue,
    showLegend,
    scaledFontSizes,
    dimensionsKey,
    selectedNodeId,
    isDark,
  ]);

  // Effect to handle legend item hover
  useEffect(() => {
    if (
      !pathSelection ||
      !centerEventLabelSelection ||
      !centerNameSelection ||
      !centerValueSelection ||
      !centerPercentageSelection ||
      !partitionedData
    )
      return;

    // Selections object for updateCenterText calls
    const selections = {
      eventLabel: centerEventLabelSelection,
      name: centerNameSelection,
      value: centerValueSelection,
      percentage: centerPercentageSelection,
    };

    // Local wrapper for updateCenterText using state selections
    const updateCenter = (node: HierarchyNode<SunburstNode> | null) => {
      updateCenterText({
        node,
        rootValue: rootRef.current?.value,
        selections,
        scaledFontSizes,
        formatValue,
        onStatusChange: setCenterStatus,
      });
    };

    if (hoveredLegendItem && !selectedNodeId) {
      // Only show hover effects if nothing is selected
      const matchingNode = findNodeById(partitionedData, hoveredLegendItem.id);

      if (matchingNode) {
        // Highlight the corresponding segment
        pathSelection.style('opacity', (p: any) =>
          p === matchingNode ? 1 : 0.3,
        );
        updateCenter(matchingNode);
      }
    } else {
      // Restore based on selection state
      if (selectedNodeId) {
        pathSelection.style('opacity', (p: any) =>
          p.data.id === selectedNodeId ? 1 : 0.3,
        );
        // Show selected node info in center
        const selectedNode = findNodeById(partitionedData, selectedNodeId);
        updateCenter(selectedNode);
      } else {
        pathSelection.style('opacity', 1);
        updateCenter(null);
      }
    }
  }, [
    hoveredLegendItem,
    pathSelection,
    centerEventLabelSelection,
    centerNameSelection,
    centerValueSelection,
    centerPercentageSelection,
    partitionedData,
    formatValue,
    selectedNodeId,
    scaledFontSizes,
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
          position: 'relative',
        }}
      >
        <svg
          ref={svgRef}
          width={layoutDimensions.width}
          height={layoutDimensions.height}
        />
        {/* Status indicator overlay - positioned at center below SVG text */}
        {centerStatus && (
          <div
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, 3.2em)',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              color: '#10b981',
              fontSize: `${scaledFontSizes.sunburstCenterPercentage}px`,
              fontWeight: 600,
              pointerEvents: 'none',
            }}
          >
            {centerStatus === 'paid' ? (
              <Icon
                ionIcon={checkmarkOutline}
                style={{
                  fontSize: `${scaledFontSizes.sunburstCenterPercentage * 1.2}px`,
                  width: `${scaledFontSizes.sunburstCenterPercentage * 1.2}px`,
                  height: `${scaledFontSizes.sunburstCenterPercentage * 1.2}px`,
                }}
              />
            ) : (
              <img
                src="/assets/icons/circle-check-big.svg"
                alt="Resolved"
                style={{
                  width: `${scaledFontSizes.sunburstCenterPercentage * 1.2}px`,
                  height: `${scaledFontSizes.sunburstCenterPercentage * 1.2}px`,
                  filter:
                    'invert(52%) sepia(87%) saturate(398%) hue-rotate(93deg) brightness(97%) contrast(92%)',
                }}
              />
            )}
            {centerStatus === 'paid' ? 'Paid' : 'Resolved'}
          </div>
        )}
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
        onItemClick={onLegendItemClick}
        onItemDoubleClick={onLegendItemDoubleClick}
        selectedItemId={selectedNodeId || null}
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
