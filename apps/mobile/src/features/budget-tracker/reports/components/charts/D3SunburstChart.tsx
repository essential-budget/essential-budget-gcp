import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useMemo,
} from 'react';
import { select, Selection } from 'd3-selection';
import { hierarchy, partition } from 'd3-hierarchy';
import { arc } from 'd3-shape';
import { scaleOrdinal } from 'd3-scale';
import { quantize } from 'd3-interpolate';
import { interpolateRainbow } from 'd3-scale-chromatic';
import type { HierarchyNode, HierarchyRectangularNode } from 'd3-hierarchy';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import { useTheme } from '@/core/contexts/ThemeContext';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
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
  /** Zoom level (1.0 = 100%) */
  zoomLevel?: number;
  /** Ref callback to attach zoom gesture handling to scroll container */
  zoomContainerRef?: (node: HTMLDivElement | null) => void;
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
type GroupSelection = Selection<SVGGElement, unknown, null, undefined>;
type UseSelection = Selection<SVGUseElement, unknown, null, undefined>;

// Parameters for updating center text
interface UpdateCenterTextParams {
  node: HierarchyNode<SunburstNode> | null;
  rootValue: number | undefined;
  selections: {
    eventLabel: TextSelection;
    statusGroup: GroupSelection;
    statusIcon: UseSelection;
    statusText: TextSelection;
    name: TextSelection;
    value: TextSelection;
    percentage: TextSelection;
  };
  scaledFontSizes: ReturnType<typeof getScaledChartFonts>;
  formatValue: (value: number) => string;
}

// Helper to update center text with node info.
// Exported for unit tests: the Paid/Resolved status-label contract for event
// nodes is asserted directly over fake selections.
export const updateCenterText = ({
  node,
  rootValue,
  selections,
  scaledFontSizes,
  formatValue,
}: UpdateCenterTextParams): void => {
  const {
    eventLabel,
    statusGroup,
    statusIcon,
    statusText,
    name,
    value,
    percentage,
  } = selections;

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
      const eventDate = event.payOn
        ? formatEventDate(new Date(event.payOn))
        : node.data.name;
      eventLabel.text(eventName);

      // Set status (Paid/Resolved) with icon - shown below event name
      const isPaid = event.sts === FlowEventStatus.Paid;
      const isResolved = event.sts === FlowEventStatus.Resolved;
      const hasStatus = isPaid || isResolved;

      if (hasStatus) {
        // Show status group with appropriate icon
        const label = isPaid ? 'Paid' : 'Resolved';
        statusGroup.style('display', null);
        statusIcon.attr(
          'href',
          isPaid ? '#sunburst-paid-icon' : '#sunburst-resolved-icon',
        );
        statusText.text(label);
        // Position icon to the left of the centered text
        // Estimate text half-width: ~0.6 * fontSize per character
        const textHalfWidth =
          (label.length * scaledFontSizes.sunburstCenterPercentage * 0.6) / 2;
        const iconSize = scaledFontSizes.sunburstCenterPercentage;
        const gap = iconSize * 0.2;
        statusIcon.attr('x', -(textHalfWidth + gap + iconSize));
      } else {
        statusGroup.style('display', 'none');
      }

      // Style date as secondary when showing event
      // Shift down if status indicator is present (status goes between name and date)
      name
        .text(eventDate)
        .attr('dy', hasStatus ? '0.5em' : '-0.5em')
        .style('font-size', `${scaledFontSizes.sunburstCenterValue}px`)
        .style('font-weight', '500')
        .style('fill', 'var(--ion-color-medium)');

      // Shift value and percentage down when status is shown
      value.attr('dy', hasStatus ? '2em' : '1em');
      percentage.attr('dy', hasStatus ? '3.5em' : '2.5em');
    } else {
      eventLabel.text('');
      statusGroup.style('display', 'none');
      // Restore primary styling and positions for non-events
      name
        .text(node.data.name)
        .attr('dy', '-0.5em')
        .style('font-size', `${scaledFontSizes.sunburstCenterName}px`)
        .style('font-weight', '600')
        .style('fill', 'var(--ion-text-color)');
      value.attr('dy', '1em');
      percentage.attr('dy', '2.5em');
    }
    value.text(formatValue(node.value || 0));
    percentage.text(`${percentageStr}%`);
  } else {
    eventLabel.text('');
    statusGroup.style('display', 'none');
    name.text('');
    value.text('');
    percentage.text('');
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

/**
 * Bridges the size ChartLayout hands to the chart render prop into the parent
 * chart's state. ChartLayout owns the ResizeObserver and re-renders ITSELF (not
 * its parent) when it measures, so this tiny child - which lives inside
 * ChartLayout's subtree - is what notices a size change and pushes it up, which
 * re-runs the draw effect. Without it, a ref write from the render prop never
 * re-triggered the draw, leaving the chart blank until an unrelated dep changed
 * (the "renders only after refresh" race). Renders nothing.
 */
const DimensionsReporter: React.FC<{
  dimensions: { width: number; height: number };
  onChange: (dimensions: { width: number; height: number }) => void;
}> = ({ dimensions, onChange }) => {
  useEffect(() => {
    onChange(dimensions);
  }, [dimensions.width, dimensions.height, onChange]);
  return null;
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
  zoomLevel = 1,
  zoomContainerRef,
}) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rootRef = useRef<any>(null);
  // Measured size, delivered by ChartLayout through the render prop and bridged
  // into state by <DimensionsReporter> (below). This must be state, not a ref:
  // ChartLayout re-renders itself (not this component) when it measures, so a
  // ref write would never re-run the draw effect.
  const [measuredDimensions, setMeasuredDimensions] = useState({
    width: 0,
    height: 0,
  });
  const handleMeasuredDimensions = useCallback(
    (dims: { width: number; height: number }) => {
      setMeasuredDimensions((prev) =>
        prev.width === dims.width && prev.height === dims.height ? prev : dims,
      );
    },
    [],
  );
  const [partitionedData, setPartitionedData] =
    useState<HierarchyNode<SunburstNode> | null>(null);
  const [pathSelection, setPathSelection] = useState<any>(null);
  const [centerEventLabelSelection, setCenterEventLabelSelection] =
    useState<any>(null);
  const [centerStatusGroupSelection, setCenterStatusGroupSelection] =
    useState<any>(null);
  const [centerStatusIconSelection, setCenterStatusIconSelection] =
    useState<any>(null);
  const [centerStatusTextSelection, setCenterStatusTextSelection] =
    useState<any>(null);
  const [centerNameSelection, setCenterNameSelection] = useState<any>(null);
  const [centerValueSelection, setCenterValueSelection] = useState<any>(null);
  const [centerPercentageSelection, setCenterPercentageSelection] =
    useState<any>(null);
  const [hoveredLegendItem, setHoveredLegendItem] =
    useState<TreeLegendItem | null>(null);

  const { isMobile } = useApp();
  const { isDark } = useTheme();

  // Convert partitioned data to TreeLegendItem format for the legend
  const legendItems = useMemo<TreeLegendItem[]>(() => {
    if (!partitionedData || !partitionedData.children) return [];
    return partitionedData.children.map(hierarchyToTreeLegendItem);
  }, [partitionedData]);

  const { fontSize } = useFontSize(); // Triggers re-render when font size changes

  // Recalculate scaled font sizes when fontSize changes
  const scaledFontSizes = useMemo(
    () => getScaledChartFonts(fontSize),
    [fontSize],
  );

  useEffect(() => {
    const dimensions = measuredDimensions;
    if (!svgRef.current || dimensions.width === 0) return;

    // Clear previous content first (before data check to remove stale segments)
    select(svgRef.current).selectAll('*').remove();

    // If no data, return after clearing
    if (!data) return;

    const radius = Math.min(dimensions.width, dimensions.height) / 2;

    // Create SVG
    const svg = select(svgRef.current)
      .attr(
        'viewBox',
        `${-dimensions.width / 2} ${-dimensions.height / 2} ${dimensions.width} ${dimensions.height}`,
      )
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
    const stripeColor = isDark
      ? 'rgba(255, 255, 255, 0.4)'
      : 'rgba(0, 0, 0, 0.15)';
    stripePattern
      .append('rect')
      .attr('width', 2)
      .attr('height', 6)
      .attr('fill', stripeColor);

    // Icon symbol for "Paid" status - simple checkmark (matches Ionicons checkmarkOutline)
    const paidIcon = defs
      .append('symbol')
      .attr('id', 'sunburst-paid-icon')
      .attr('viewBox', '0 0 512 512');
    paidIcon
      .append('path')
      .attr('fill', 'none')
      .attr('stroke', 'currentColor')
      .attr('stroke-linecap', 'round')
      .attr('stroke-linejoin', 'round')
      .attr('stroke-width', '32')
      .attr('d', 'M416 128L192 384l-96-96');

    // Icon symbol for "Resolved" status - circle with checkmark (matches circle-check-big.svg)
    const resolvedIcon = defs
      .append('symbol')
      .attr('id', 'sunburst-resolved-icon')
      .attr('viewBox', '0 0 24 24');
    resolvedIcon
      .append('path')
      .attr('fill', 'none')
      .attr('stroke', 'currentColor')
      .attr('stroke-width', '2')
      .attr('stroke-linecap', 'round')
      .attr('stroke-linejoin', 'round')
      .attr('d', 'M21.801 10A10 10 0 1 1 17 3.335');
    resolvedIcon
      .append('path')
      .attr('fill', 'none')
      .attr('stroke', 'currentColor')
      .attr('stroke-width', '2')
      .attr('stroke-linecap', 'round')
      .attr('stroke-linejoin', 'round')
      .attr('d', 'm9 11 3 3L22 4');

    // Create arcs group
    const arcsGroup = svg.append('g').attr('class', 'sunburst-arcs');

    // Filter function for non-root nodes
    const nonRootNodes = partitionedRoot
      .descendants()
      .filter((d) => d.depth > 0);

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
        partitionedRoot
          .descendants()
          .filter((d) => d.depth > 0 && d.data.fromHistory),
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

    // Status indicator (Paid/Resolved) with icon - shown below event name when applicable
    const statusIconSize = scaledFontSizes.sunburstCenterPercentage;
    const statusFontSize = scaledFontSizes.sunburstCenterPercentage;

    const centerStatusGroup = centerTextGroup
      .append('g')
      .attr('class', 'status-indicator')
      .style('display', 'none') // Hidden by default
      .style('pointer-events', 'none');

    // Icon positioned to the left of the centered text
    const centerStatusIcon = centerStatusGroup
      .append('use')
      .attr('width', statusIconSize)
      .attr('height', statusIconSize)
      .attr('y', -statusFontSize * 1.7) // Vertically centered with text at dy=-0.7em
      .style('color', '#10b981');

    // Text centered like all other lines
    const centerStatusText = centerStatusGroup
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('dy', '-0.8em') // Aligned with icon
      .style('font-size', `${statusFontSize}px`)
      .style('font-weight', '600')
      .style('fill', '#10b981');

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
    setCenterStatusGroupSelection(centerStatusGroup);
    setCenterStatusIconSelection(centerStatusIcon);
    setCenterStatusTextSelection(centerStatusText);
    setCenterNameSelection(centerName);
    setCenterValueSelection(centerValue);
    setCenterPercentageSelection(centerPercentage);

    // Local selections object for updateCenterText calls in this effect
    const selections = {
      eventLabel: centerEventLabel,
      statusGroup: centerStatusGroup,
      statusIcon: centerStatusIcon,
      statusText: centerStatusText,
      name: centerName,
      value: centerValue,
      percentage: centerPercentage,
    };

    // Local wrapper for updateCenterText using this effect's selections
    const updateCenter = (
      node: HierarchyRectangularNode<SunburstNode> | null,
    ) => {
      updateCenterText({
        node,
        rootValue: root.value,
        selections,
        scaledFontSizes,
        formatValue,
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
        centerStatusGroup.style('display', 'none');
        centerName.text('');
        centerValue.text('');
        centerPercentage.text('');
      }
    });
  }, [
    data,
    measuredDimensions,
    onSegmentClick,
    onSegmentDoubleClick,
    formatValue,
    showLegend,
    scaledFontSizes,
    selectedNodeId,
    isDark,
  ]);

  // Effect to handle legend item hover
  useEffect(() => {
    if (
      !pathSelection ||
      !centerEventLabelSelection ||
      !centerStatusGroupSelection ||
      !centerStatusIconSelection ||
      !centerStatusTextSelection ||
      !centerNameSelection ||
      !centerValueSelection ||
      !centerPercentageSelection ||
      !partitionedData
    )
      return;

    // Selections object for updateCenterText calls
    const selections = {
      eventLabel: centerEventLabelSelection,
      statusGroup: centerStatusGroupSelection,
      statusIcon: centerStatusIconSelection,
      statusText: centerStatusTextSelection,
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
    centerStatusGroupSelection,
    centerStatusIconSelection,
    centerStatusTextSelection,
    centerNameSelection,
    centerValueSelection,
    centerPercentageSelection,
    partitionedData,
    formatValue,
    selectedNodeId,
    scaledFontSizes,
  ]);

  // Render chart content
  const renderChartContent = (dims: { width: number; height: number }) => {
    // Size the SVG straight from the passed dimensions; <DimensionsReporter>
    // (below) mirrors them into state so the draw effect re-runs on resize.
    const chartWidth = dims.width;
    const chartHeight = dims.height;

    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          position: 'relative',
        }}
      >
        <DimensionsReporter
          dimensions={dims}
          onChange={handleMeasuredDimensions}
        />
        {/* Scroll container for zoom */}
        <div
          ref={zoomContainerRef}
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
            overflow: 'auto',
            WebkitOverflowScrolling: 'touch',
            overscrollBehavior: 'contain',
            // Center content when not zoomed
            display: zoomLevel === 1 ? 'flex' : undefined,
            justifyContent: zoomLevel === 1 ? 'center' : undefined,
            alignItems: zoomLevel === 1 ? 'center' : undefined,
          }}
        >
          {/* Chart and status wrapper - scales together with zoom */}
          <div
            style={{
              position: 'relative',
              width: chartWidth,
              height: chartHeight,
              flexShrink: 0,
              transform: zoomLevel !== 1 ? `scale(${zoomLevel})` : undefined,
              transformOrigin: 'top left',
            }}
          >
            <svg
              ref={svgRef}
              width={chartWidth}
              height={chartHeight}
              style={{
                display: 'block',
              }}
            />
          </div>
          {/* Spacer for scroll container when zoomed */}
          {zoomLevel > 1 && (
            <div
              style={{
                width: chartWidth * zoomLevel,
                height: chartHeight * zoomLevel,
                pointerEvents: 'none',
                position: 'absolute',
                top: 0,
                left: 0,
              }}
            />
          )}
        </div>
      </div>
    );
  };

  // Legend content
  const legendContent =
    showLegend && partitionedData ? (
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

// React.memo (R-M4): ChartsPage holds ~30 state slices; without memo
// every page state change re-rendered the mounted 2-3k-line chart
// component (draw effects were guarded, but the render pass was not).
export default React.memo(D3SunburstChart);
