import { select } from 'd3-selection';
import {
  sankey,
  sankeyLinkHorizontal,
  SankeyNode,
  SankeyLink,
} from 'd3-sankey';
import { scaleOrdinal } from 'd3-scale';
import { quantize } from 'd3-interpolate';
import { interpolateRainbow } from 'd3-scale-chromatic';
import { ItemEvent, Category } from '@my-eb-app/shared/types/budget-tracker';
import { calculateDimensions, formatCurrency } from './d3ChartUtils';

interface SankeyDataNode {
  id: string;
  name: string;
  color: string;
}

interface SankeyDataLink {
  source: string;
  target: string;
  value: number;
  events: ItemEvent[];
}

interface SankeyData {
  nodes: SankeyDataNode[];
  links: SankeyDataLink[];
}

interface ChartDataPoint {
  label: string;
  date: Date;
  income: number;
  expense: number;
  net: number;
  incomeEvents: ItemEvent[];
  expenseEvents: ItemEvent[];
}

/**
 * Build Sankey diagram data from chart data points
 * Flow structure:
 * - Left: Income items + "From Savings" (if deficit)
 * - Middle: Available Funds
 * - Right: Expense items + "To Savings" (if surplus)
 */
function buildSankeyData(
  chartData: ChartDataPoint[],
  categories: Category[],
): SankeyData {
  const nodes: SankeyDataNode[] = [];
  const links: SankeyDataLink[] = [];

  // Create category lookup map
  const categoryMap = new Map<string, Category>();
  categories.forEach((cat) => {
    if (cat.id) categoryMap.set(cat.id, cat);
  });

  // Define color palette
  // Green shades for income sources
  const incomeColors = [
    '#10b981', // emerald-500
    '#059669', // emerald-600
    '#047857', // emerald-700
    '#34d399', // emerald-400
    '#6ee7b7', // emerald-300
    '#a7f3d0', // emerald-200
  ];

  // Pastel/distinct colors for expense categories (matching example style)
  const expenseColors = [
    '#fbbf24', // amber-400 (yellow/gold - like Mortgage)
    '#f9a8d4', // pink-300 (pink - like Loan Repayment)
    '#c4b5fd', // violet-300 (purple - like Insurance)
    '#93c5fd', // blue-300 (blue - like Bills & Utilities)
    '#fdba74', // orange-300 (orange - like Food & Dining)
    '#fca5a5', // red-300 (coral - like Travel)
    '#d8b4fe', // purple-300
    '#fde047', // yellow-300
    '#f0abfc', // fuchsia-300
    '#a5b4fc', // indigo-300
  ];

  // Aggregate all events across all periods
  const allIncomeEvents: ItemEvent[] = [];
  const allExpenseEvents: ItemEvent[] = [];

  chartData.forEach((period) => {
    allIncomeEvents.push(...period.incomeEvents);
    allExpenseEvents.push(...period.expenseEvents);
  });

  console.log('[Sankey buildData] Events:', {
    chartDataPoints: chartData.length,
    totalIncomeEvents: allIncomeEvents.length,
    totalExpenseEvents: allExpenseEvents.length,
  });

  // Group income events by item NAME (aggregate all occurrences of same item)
  const incomeByItem = new Map<string, { itemName: string; total: number; category: Category; events: ItemEvent[] }>();
  allIncomeEvents.forEach((event) => {
    const itemName = event.item?.nm;
    const catId = event.item?.category?.id;
    if (!itemName || !catId) return;

    const category = categoryMap.get(catId);
    if (!category) return;

    if (!incomeByItem.has(itemName)) {
      incomeByItem.set(itemName, { itemName, total: 0, category, events: [] });
    }

    const itemData = incomeByItem.get(itemName)!;
    itemData.total += event.amt || 0;
    itemData.events.push(event);
  });

  // Group expense events by item NAME (aggregate all occurrences of same item)
  const expenseByItem = new Map<string, { itemName: string; total: number; category: Category; events: ItemEvent[] }>();
  allExpenseEvents.forEach((event) => {
    const itemName = event.item?.nm;
    const catId = event.item?.category?.id;
    if (!itemName || !catId) return;

    const category = categoryMap.get(catId);
    if (!category) return;

    if (!expenseByItem.has(itemName)) {
      expenseByItem.set(itemName, { itemName, total: 0, category, events: [] });
    }

    const itemData = expenseByItem.get(itemName)!;
    itemData.total += event.amt || 0;
    itemData.events.push(event);
  });

  // Calculate totals
  const totalIncome = Array.from(incomeByItem.values()).reduce((sum, data) => sum + data.total, 0);
  const totalExpense = Array.from(expenseByItem.values()).reduce((sum, data) => sum + data.total, 0);
  const netFlow = totalIncome - totalExpense;

  // Determine if we need "From Savings" or "To Savings" nodes
  const hasDeficit = netFlow < 0; // expenses > income
  const hasSurplus = netFlow > 0; // income > expenses
  const deficit = Math.abs(Math.min(netFlow, 0));
  const surplus = Math.max(netFlow, 0);

  // Create nodes with appropriate colors
  const nodeIds = new Set<string>();
  let incomeColorIndex = 0;
  let expenseColorIndex = 0;

  // LEFT SIDE SOURCES
  // Income item nodes - individual income items with green shades
  incomeByItem.forEach((data, itemName) => {
    const nodeId = `income-item-${itemName}`;
    nodes.push({
      id: nodeId,
      name: itemName,
      color: incomeColors[incomeColorIndex % incomeColors.length],
    });
    nodeIds.add(nodeId);
    incomeColorIndex++;
  });

  // "From Savings" node (if expenses > income)
  if (hasDeficit && deficit > 0) {
    nodes.push({
      id: 'from-savings',
      name: 'From Savings',
      color: '#6b7280', // gray-500
    });
    nodeIds.add('from-savings');
  }

  // MIDDLE
  // Available Funds node (receives all sources, distributes to all uses)
  const availableFundsId = 'available-funds';
  nodes.push({
    id: availableFundsId,
    name: 'Available Funds',
    color: '#059669', // emerald-600
  });
  nodeIds.add(availableFundsId);

  // RIGHT SIDE USES
  // Expense item nodes - individual expense items with pastel colors
  expenseByItem.forEach((data, itemName) => {
    const nodeId = `expense-item-${itemName}`;
    nodes.push({
      id: nodeId,
      name: itemName,
      color: expenseColors[expenseColorIndex % expenseColors.length],
    });
    nodeIds.add(nodeId);
    expenseColorIndex++;
  });

  // "To Savings" node (if income > expenses)
  if (hasSurplus && surplus > 0) {
    nodes.push({
      id: 'to-savings',
      name: 'To Savings',
      color: '#10b981', // emerald-500 (positive outcome)
    });
    nodeIds.add('to-savings');
  }

  // CREATE LINKS
  // Left side -> Available Funds
  incomeByItem.forEach((data, itemName) => {
    links.push({
      source: `income-item-${itemName}`,
      target: availableFundsId,
      value: data.total,
      events: data.events,
    });
  });

  if (hasDeficit && deficit > 0) {
    links.push({
      source: 'from-savings',
      target: availableFundsId,
      value: deficit,
      events: [],
    });
  }

  // Available Funds -> Right side
  expenseByItem.forEach((data, itemName) => {
    links.push({
      source: availableFundsId,
      target: `expense-item-${itemName}`,
      value: data.total,
      events: data.events,
    });
  });

  if (hasSurplus && surplus > 0) {
    links.push({
      source: availableFundsId,
      target: 'to-savings',
      value: surplus,
      events: [],
    });
  }

  return { nodes, links };
}

interface RenderSankeyChartOptions {
  svgElement: SVGSVGElement;
  chartData: ChartDataPoint[];
  categories: Category[];
  currency: string;
  width: number;
  height: number;
  fontSize: number;
  onLinkHover?: (link: SankeyDataLink | null) => void;
  onNodeHover?: (node: SankeyDataNode | null) => void;
  hoveredEventId?: string | null;
}

export interface SankeyChartElements {
  nodes: any;
  links: any;
  graph: {
    nodes: SankeyNode<SankeyDataNode, SankeyDataLink>[];
    links: SankeyLink<SankeyDataNode, SankeyDataLink>[];
  };
}

/**
 * Render a Sankey diagram showing cash flow from income categories through net to expense categories
 */
export function renderSankeyChart(options: RenderSankeyChartOptions): SankeyChartElements | null {
  const {
    svgElement,
    chartData,
    categories,
    currency,
    width,
    height,
    fontSize,
    onLinkHover,
    onNodeHover,
    hoveredEventId,
  } = options;

  const svg = select(svgElement);

  // Clear previous content
  svg.selectAll('*').remove();

  if (chartData.length === 0) {
    console.log('[Sankey] No chart data');
    return null;
  }

  // Build Sankey data
  const sankeyData = buildSankeyData(chartData, categories);

  console.log('[Sankey] Built data:', {
    nodeCount: sankeyData.nodes.length,
    linkCount: sankeyData.links.length,
    nodes: sankeyData.nodes.map(n => n.name),
    links: sankeyData.links.map(l => `${l.source} -> ${l.target}: ${l.value}`),
  });

  // If there are no links (no income AND no expenses), can't show a flow diagram
  if (sankeyData.links.length === 0) {
    console.log('[Sankey] No links - cannot render');
    return null;
  }

  // Sanity check - should always have at least Available Funds node
  if (sankeyData.nodes.length === 0) {
    console.log('[Sankey] No nodes - cannot render');
    return null;
  }

  // Calculate max label width needed
  const maxLabelLength = Math.max(
    ...sankeyData.nodes.map(n => (n.name || '').length)
  );
  const estimatedLabelWidth = Math.min(maxLabelLength * 7, 150); // ~7px per char, max 150px

  const margins = {
    top: 30,
    right: estimatedLabelWidth + 40, // Space for right-side labels + values
    bottom: 30,
    left: estimatedLabelWidth + 40, // Space for left-side labels + values
  };

  const dims = calculateDimensions(width, height, margins);

  // Create Sankey layout
  const sankeyLayout = sankey<SankeyDataNode, SankeyDataLink>()
    .nodeId((d) => d.id)
    .nodeWidth(20)
    .nodePadding(15)
    .extent([
      [0, 0],
      [dims.innerWidth, dims.innerHeight],
    ]);

  // Compute layout
  const graph = sankeyLayout({
    nodes: sankeyData.nodes.map((d) => ({ ...d })),
    links: sankeyData.links.map((d) => ({ ...d })),
  });

  // Create main group
  const g = svg
    .append('g')
    .attr('transform', `translate(${dims.marginLeft},${dims.marginTop})`);

  // Create gradients for links
  const defs = svg.append('defs');
  graph.links.forEach((link, i) => {
    const sourceNode = link.source as SankeyNode<SankeyDataNode, SankeyDataLink>;
    const targetNode = link.target as SankeyNode<SankeyDataNode, SankeyDataLink>;
    const gradientId = `gradient-${i}`;

    const gradient = defs
      .append('linearGradient')
      .attr('id', gradientId)
      .attr('gradientUnits', 'userSpaceOnUse')
      .attr('x1', sourceNode.x1 || 0)
      .attr('x2', targetNode.x0 || 0);

    gradient
      .append('stop')
      .attr('offset', '0%')
      .attr('stop-color', sourceNode.color || '#999');

    gradient
      .append('stop')
      .attr('offset', '100%')
      .attr('stop-color', targetNode.color || '#999');
  });

  // Draw links with gradients
  const links = g
    .append('g')
    .attr('class', 'sankey-links')
    .selectAll('path')
    .data(graph.links)
    .join('path')
    .attr('d', sankeyLinkHorizontal())
    .attr('stroke', (d, i) => `url(#gradient-${i})`)
    .attr('stroke-width', (d) => Math.max(1, d.width || 0))
    .attr('fill', 'none')
    .attr('opacity', 0.6) // Softer, more translucent like the example
    .style('cursor', 'pointer')
    .on('mouseenter', function (event, d) {
      // Highlight link - no size change, just opacity
      select(this).attr('opacity', 0.85);

      onLinkHover?.(d as unknown as SankeyDataLink);
    })
    .on('mouseleave', function (event, d) {
      // Reset link opacity
      select(this).attr('opacity', 0.6);

      onLinkHover?.(null);
    });

  // Draw nodes
  const nodes = g
    .append('g')
    .attr('class', 'sankey-nodes')
    .selectAll('rect')
    .data(graph.nodes)
    .join('rect')
    .attr('x', (d) => d.x0 || 0)
    .attr('y', (d) => d.y0 || 0)
    .attr('width', (d) => (d.x1 || 0) - (d.x0 || 0))
    .attr('height', (d) => (d.y1 || 0) - (d.y0 || 0))
    .attr('fill', (d) => d.color || '#999')
    .attr('rx', 4)
    .attr('ry', 4)
    .style('cursor', 'pointer')
    .on('mouseenter', function (event, d) {
      // Highlight node
      select(this).attr('opacity', 0.8);

      onNodeHover?.(d as unknown as SankeyDataNode);
    })
    .on('mouseleave', function () {
      // Reset node
      select(this).attr('opacity', 1);

      onNodeHover?.(null);
    });

  // Add node labels - positioned based on node size
  const labelFontSize = Math.max(fontSize - 2, 10);

  const labelGroup = g.append('g')
    .attr('class', 'sankey-labels');

  graph.nodes.forEach((d) => {
    const x0 = d.x0 || 0;
    const x1 = d.x1 || 0;
    const y0 = d.y0 || 0;
    const y1 = d.y1 || 0;
    const y = (y0 + y1) / 2;
    const nodeHeight = y1 - y0;
    const nodeWidth = x1 - x0;
    const node = d as SankeyNode<SankeyDataNode, SankeyDataLink>;
    const nodeName = node.name || '';
    const nodeValue = formatCurrency(d.value || 0, currency, true);

    // Calculate text color that contrasts with node background
    // For light/pastel node colors, use dark text; for dark colors, use white text
    const nodeColor = node.color || '#999';
    const rgb = nodeColor.match(/\w\w/g)?.map((x) => parseInt(x, 16)) || [153, 153, 153];
    const luminance = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    const textColor = luminance > 0.6 ? '#000000' : '#ffffff';

    // Determine position: left column or right column
    const isLeftSide = x0 < dims.innerWidth / 2;

    // For very small nodes (< 15px), position label outside
    // For medium nodes (15-30px), show name only inside
    // For large nodes (>= 30px), show name and value inside
    const verySmall = nodeHeight < 15;
    const medium = nodeHeight >= 15 && nodeHeight < 30;
    const large = nodeHeight >= 30;

    if (verySmall) {
      // Position label to the right of the node with smaller font
      const labelX = x1 + 8;
      const smallFontSize = Math.max(labelFontSize - 2, 8);

      labelGroup.append('text')
        .attr('x', labelX)
        .attr('y', y)
        .attr('dy', '0.35em')
        .attr('text-anchor', 'start')
        .style('font-size', `${smallFontSize}px`)
        .style('font-weight', '400')
        .style('fill', 'var(--ion-text-color)')
        .style('pointer-events', 'none')
        .text(`${nodeName} (${nodeValue})`);
    } else if (medium) {
      // Show name inside, centered
      labelGroup.append('text')
        .attr('x', (x0 + x1) / 2)
        .attr('y', y)
        .attr('dy', '0.35em')
        .attr('text-anchor', 'middle')
        .style('font-size', `${labelFontSize - 1}px`)
        .style('font-weight', '500')
        .style('fill', textColor)
        .style('pointer-events', 'none')
        .text(nodeName);
    } else if (large) {
      // Show name and value inside, stacked
      labelGroup.append('text')
        .attr('x', (x0 + x1) / 2)
        .attr('y', y - 6)
        .attr('dy', '0.35em')
        .attr('text-anchor', 'middle')
        .style('font-size', `${labelFontSize}px`)
        .style('font-weight', '500')
        .style('fill', textColor)
        .style('pointer-events', 'none')
        .text(nodeName);

      labelGroup.append('text')
        .attr('x', (x0 + x1) / 2)
        .attr('y', y + 6)
        .attr('dy', '0.35em')
        .attr('text-anchor', 'middle')
        .style('font-size', `${labelFontSize - 2}px`)
        .style('font-weight', '400')
        .style('fill', textColor)
        .style('opacity', 0.9)
        .style('pointer-events', 'none')
        .text(nodeValue);
    }
  });

  // Handle legend hover highlighting
  if (hoveredEventId) {
    // Find which link/node contains this event
    let foundInLink: SankeyLink<SankeyDataNode, SankeyDataLink> | null = null;

    // Search through links for the event
    graph.links.forEach((link) => {
      const linkData = link as unknown as SankeyDataLink;
      if (linkData.events?.some(e => e.id === hoveredEventId)) {
        foundInLink = link;
      }
    });

    if (foundInLink) {
      // Dim all links except the hovered one
      links.attr('opacity', (d: any) => d === foundInLink ? 0.85 : 0.2);

      // Highlight source and target nodes
      const linkWithNodes = foundInLink as any;
      const sourceNode = linkWithNodes.source;
      const targetNode = linkWithNodes.target;

      nodes.attr('opacity', (d: any) => {
        return d === sourceNode || d === targetNode ? 1 : 0.3;
      });
    }
  } else {
    // Reset all opacities when no hover
    links.attr('opacity', 0.6);
    nodes.attr('opacity', 1);
  }

  return { nodes, links, graph };
}
