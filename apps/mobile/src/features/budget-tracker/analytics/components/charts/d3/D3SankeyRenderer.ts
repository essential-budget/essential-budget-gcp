import { select } from 'd3-selection';
import {
  sankey,
  sankeyLinkHorizontal,
  sankeyLeft,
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
  depth?: number; // Explicit layer/column position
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
 * Flow structure (hierarchical by account):
 * - Left: Accounts (with "From Account Bal" + Income items per account)
 * - Middle: Categories → Subcategories (if applicable)
 * - Right: Individual expense items
 * - Transfers: Show money moving between accounts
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
  const accountColors = [
    '#3b82f6', // blue-500
    '#8b5cf6', // violet-500
    '#ec4899', // pink-500
    '#14b8a6', // teal-500
  ];

  const incomeColors = [
    '#10b981', // emerald-500
    '#059669', // emerald-600
    '#047857', // emerald-700
    '#34d399', // emerald-400
  ];

  const categoryColors = [
    '#fbbf24', // amber-400
    '#f9a8d4', // pink-300
    '#c4b5fd', // violet-300
    '#93c5fd', // blue-300
    '#fdba74', // orange-300
    '#fca5a5', // red-300
    '#d8b4fe', // purple-300
    '#fde047', // yellow-300
  ];

  const transferColor = '#6b7280'; // gray-500

  // Aggregate all events across all periods
  const allIncomeEvents: ItemEvent[] = [];
  const allExpenseEvents: ItemEvent[] = [];
  const allTransferEvents: ItemEvent[] = [];

  chartData.forEach((period) => {
    allIncomeEvents.push(...period.incomeEvents);
    allExpenseEvents.push(...period.expenseEvents);
  });

  console.log('[Sankey buildData] Events:', {
    chartDataPoints: chartData.length,
    totalIncomeEvents: allIncomeEvents.length,
    totalExpenseEvents: allExpenseEvents.length,
  });

  // Group events by account
  interface AccountData {
    accountId: string;
    accountName: string;
    incomeEvents: ItemEvent[];
    expenseEvents: ItemEvent[];
    transferOutEvents: ItemEvent[];
    transferInEvents: ItemEvent[];
    totalIncome: number;
    totalExpense: number;
    totalTransferOut: number;
    totalTransferIn: number;
  }

  const accountDataMap = new Map<string, AccountData>();

  // Helper to get or create account data
  const getAccountData = (event: ItemEvent): AccountData => {
    const accountId = event.item?.account?.id || 'unknown';
    const accountName = event.item?.account?.nm || 'Unknown Account';

    if (!accountDataMap.has(accountId)) {
      accountDataMap.set(accountId, {
        accountId,
        accountName,
        incomeEvents: [],
        expenseEvents: [],
        transferOutEvents: [],
        transferInEvents: [],
        totalIncome: 0,
        totalExpense: 0,
        totalTransferOut: 0,
        totalTransferIn: 0,
      });
    }
    return accountDataMap.get(accountId)!;
  };

  // Categorize all events by account and type
  allIncomeEvents.forEach((event) => {
    const accountData = getAccountData(event);
    accountData.incomeEvents.push(event);
    accountData.totalIncome += event.amt || 0;
  });

  allExpenseEvents.forEach((event) => {
    const category = categoryMap.get(event.item?.category?.id || '');

    if (category?.typ === 'T') {
      // Transfer event
      const accountData = getAccountData(event);
      accountData.transferOutEvents.push(event);
      accountData.totalTransferOut += event.amt || 0;

      // Track destination account for transfer-in
      const destAccountId = event.item?.xfr;
      if (destAccountId) {
        // Create a synthetic event for the destination account
        const destAccount = accountDataMap.get(destAccountId);
        if (destAccount) {
          destAccount.transferInEvents.push(event);
          destAccount.totalTransferIn += event.amt || 0;
        } else if (destAccountId) {
          // Destination account not yet in map - create it
          const destAccountName = `Account ${destAccountId}`;
          accountDataMap.set(destAccountId, {
            accountId: destAccountId,
            accountName: destAccountName,
            incomeEvents: [],
            expenseEvents: [],
            transferOutEvents: [],
            transferInEvents: [event],
            totalIncome: 0,
            totalExpense: 0,
            totalTransferOut: 0,
            totalTransferIn: event.amt || 0,
          });
        }
      }
      allTransferEvents.push(event);
    } else {
      // Regular expense
      const accountData = getAccountData(event);
      accountData.expenseEvents.push(event);
      accountData.totalExpense += event.amt || 0;
    }
  });

  // Build hierarchical structure for each account
  let accountColorIndex = 0;
  let categoryColorIndex = 0;

  accountDataMap.forEach((accountData) => {
    const accountColor = accountColors[accountColorIndex % accountColors.length];
    accountColorIndex++;

    // LEFT SIDE: Account node
    const accountNodeId = `account-${accountData.accountId}`;
    nodes.push({
      id: accountNodeId,
      name: accountData.accountName,
      color: accountColor,
      depth: 3, // Accounts at depth 3 (middle of the flow)
    });

    // Calculate "From Account Bal" = totalExpense + totalTransferOut - totalIncome - totalTransferIn
    const fromAccountBal = accountData.totalExpense + accountData.totalTransferOut - accountData.totalIncome - accountData.totalTransferIn;

    // Create "From Account Bal" node if there's a deficit (will be linked later, after account → expenses)
    let fromBalNodeId: string | null = null;
    if (fromAccountBal > 0) {
      // Need to draw from account balance - place it between account and expenses
      fromBalNodeId = `from-bal-${accountData.accountId}`;
      nodes.push({
        id: fromBalNodeId,
        name: 'From Account Bal',
        color: '#9ca3af', // gray-400
        depth: 3.5, // Between account (depth 3) and expense categories (depth 4)
      });

      // Link from account to "From Account Bal"
      links.push({
        source: accountNodeId,
        target: fromBalNodeId,
        value: fromAccountBal,
        events: [],
      });
    }

    // Income sources for this account - with category hierarchy
    interface CategoryNode {
      categoryId: string;
      categoryName: string;
      isSubcategory: boolean;
      parentCategoryId?: string;
      items: Map<string, { total: number; events: ItemEvent[] }>;
      total: number;
    }

    const incomeCategoryNodes = new Map<string, CategoryNode>();

    accountData.incomeEvents.forEach((event) => {
      const category = categoryMap.get(event.item?.category?.id || '');
      if (!category) return;

      const isSubcategory = !!category.par;
      const categoryId = category.id!;
      const categoryName = category.nm;
      const parentCategoryId = category.par;

      // Get or create category node
      if (!incomeCategoryNodes.has(categoryId)) {
        incomeCategoryNodes.set(categoryId, {
          categoryId,
          categoryName,
          isSubcategory,
          parentCategoryId,
          items: new Map(),
          total: 0,
        });
      }

      const catNode = incomeCategoryNodes.get(categoryId)!;
      const itemName = event.item?.nm || 'Unknown';

      if (!catNode.items.has(itemName)) {
        catNode.items.set(itemName, { total: 0, events: [] });
      }

      const itemData = catNode.items.get(itemName)!;
      itemData.total += event.amt || 0;
      itemData.events.push(event);
      catNode.total += event.amt || 0;

      // IMPORTANT: Ensure parent category exists even if it has no direct items
      if (isSubcategory && parentCategoryId) {
        if (!incomeCategoryNodes.has(parentCategoryId)) {
          const parentCategory = categoryMap.get(parentCategoryId);
          if (parentCategory) {
            incomeCategoryNodes.set(parentCategoryId, {
              categoryId: parentCategoryId,
              categoryName: parentCategory.nm,
              isSubcategory: !!parentCategory.par,
              parentCategoryId: parentCategory.par,
              items: new Map(),
              total: 0, // Will be calculated as sum of children
            });
          }
        }
      }
    });

    // Calculate parent category totals for income (sum of subcategories)
    incomeCategoryNodes.forEach((catNode) => {
      if (catNode.isSubcategory && catNode.parentCategoryId) {
        const parentNode = incomeCategoryNodes.get(catNode.parentCategoryId);
        if (parentNode) {
          parentNode.total += catNode.total;
        }
      }
    });

    // Create nodes for income categories/subcategories and items
    let incomeColorIndex = 0;
    incomeCategoryNodes.forEach((catNode) => {
      const categoryNodeId = `income-category-${accountData.accountId}-${catNode.categoryId}`;

      // Income Category/Subcategory node
      const categoryDepth = catNode.isSubcategory ? 1 : 0; // Top-level categories at depth 0, subcategories at depth 1
      nodes.push({
        id: categoryNodeId,
        name: catNode.categoryName,
        color: incomeColors[incomeColorIndex % incomeColors.length],
        depth: categoryDepth,
      });
      incomeColorIndex++;

      // Link for category hierarchy (parent → subcategory)
      if (catNode.isSubcategory && catNode.parentCategoryId) {
        // Link from parent category to subcategory
        const parentNodeId = `income-category-${accountData.accountId}-${catNode.parentCategoryId}`;
        links.push({
          source: parentNodeId,
          target: categoryNodeId,
          value: catNode.total,
          events: [],
        });
      }

      // Income items - create nodes and link from category to item
      catNode.items.forEach((itemData, itemName) => {
        const itemNodeId = `income-item-${accountData.accountId}-${catNode.categoryId}-${itemName}`;
        nodes.push({
          id: itemNodeId,
          name: itemName,
          color: incomeColors[incomeColorIndex % incomeColors.length],
          depth: 2, // Income items at depth 2
        });

        // Link from category/subcategory to item (left to right)
        links.push({
          source: categoryNodeId,
          target: itemNodeId,
          value: itemData.total,
          events: itemData.events,
        });

        // Link from item to account (left to right)
        links.push({
          source: itemNodeId,
          target: accountNodeId,
          value: itemData.total,
          events: itemData.events,
        });
      });
    });

    // MIDDLE: Categories and Subcategories for this account's expenses
    // Group expenses by category hierarchy
    const categoryNodes = new Map<string, CategoryNode>();

    accountData.expenseEvents.forEach((event) => {
      const category = categoryMap.get(event.item?.category?.id || '');
      if (!category) return;

      const isSubcategory = !!category.par;
      const categoryId = category.id!;
      const categoryName = category.nm;
      const parentCategoryId = category.par;

      // Get or create category node
      if (!categoryNodes.has(categoryId)) {
        categoryNodes.set(categoryId, {
          categoryId,
          categoryName,
          isSubcategory,
          parentCategoryId,
          items: new Map(),
          total: 0,
        });
      }

      const catNode = categoryNodes.get(categoryId)!;
      const itemName = event.item?.nm || 'Unknown';

      if (!catNode.items.has(itemName)) {
        catNode.items.set(itemName, { total: 0, events: [] });
      }

      const itemData = catNode.items.get(itemName)!;
      itemData.total += event.amt || 0;
      itemData.events.push(event);
      catNode.total += event.amt || 0;

      // IMPORTANT: Ensure parent category exists even if it has no direct items
      if (isSubcategory && parentCategoryId) {
        if (!categoryNodes.has(parentCategoryId)) {
          const parentCategory = categoryMap.get(parentCategoryId);
          if (parentCategory) {
            categoryNodes.set(parentCategoryId, {
              categoryId: parentCategoryId,
              categoryName: parentCategory.nm,
              isSubcategory: !!parentCategory.par,
              parentCategoryId: parentCategory.par,
              items: new Map(),
              total: 0, // Will be calculated as sum of children
            });
          }
        }
      }
    });

    // Calculate parent category totals (sum of subcategories)
    categoryNodes.forEach((catNode) => {
      if (catNode.isSubcategory && catNode.parentCategoryId) {
        const parentNode = categoryNodes.get(catNode.parentCategoryId);
        if (parentNode) {
          parentNode.total += catNode.total;
        }
      }
    });

    // Create nodes for categories/subcategories and items
    categoryNodes.forEach((catNode) => {
      const categoryNodeId = `category-${accountData.accountId}-${catNode.categoryId}`;

      // Category/Subcategory node
      const categoryDepth = catNode.isSubcategory ? 5 : 4; // Top-level expense categories at depth 4, subcategories at depth 5
      nodes.push({
        id: categoryNodeId,
        name: catNode.categoryName,
        color: categoryColors[categoryColorIndex % categoryColors.length],
        depth: categoryDepth,
      });
      categoryColorIndex++;

      // Link from account to category
      if (catNode.isSubcategory && catNode.parentCategoryId) {
        // Link from parent category to subcategory
        const parentNodeId = `category-${accountData.accountId}-${catNode.parentCategoryId}`;
        links.push({
          source: parentNodeId,
          target: categoryNodeId,
          value: catNode.total,
          events: [],
        });
      } else {
        // Link from account or "From Account Bal" to top-level category
        const sourceNodeId = fromBalNodeId || accountNodeId;
        links.push({
          source: sourceNodeId,
          target: categoryNodeId,
          value: catNode.total,
          events: [],
        });
      }

      // RIGHT SIDE: Individual expense items
      catNode.items.forEach((itemData, itemName) => {
        const itemNodeId = `item-${accountData.accountId}-${catNode.categoryId}-${itemName}`;
        nodes.push({
          id: itemNodeId,
          name: itemName,
          color: categoryColors[categoryColorIndex % categoryColors.length],
          depth: 6, // Expense items at depth 6 (rightmost)
        });

        links.push({
          source: categoryNodeId,
          target: itemNodeId,
          value: itemData.total,
          events: itemData.events,
        });
      });
    });

    // Handle transfers out from this account
    accountData.transferOutEvents.forEach((event) => {
      const destAccountId = event.item?.xfr;
      if (!destAccountId) return;

      const transferNodeId = `transfer-${accountData.accountId}-${destAccountId}`;
      const destAccountData = accountDataMap.get(destAccountId);

      if (destAccountData) {
        // Create transfer node if not exists
        if (!nodes.find(n => n.id === transferNodeId)) {
          nodes.push({
            id: transferNodeId,
            name: `Transfer to ${destAccountData.accountName}`,
            color: transferColor,
          });

          // Link from source account to transfer node
          links.push({
            source: accountNodeId,
            target: transferNodeId,
            value: event.amt || 0,
            events: [event],
          });

          // Link from transfer node to destination account
          const destAccountNodeId = `account-${destAccountId}`;
          links.push({
            source: transferNodeId,
            target: destAccountNodeId,
            value: event.amt || 0,
            events: [event],
          });
        }
      }
    });
  });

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

  console.log('[Sankey] Built data:', JSON.stringify({
    nodeCount: sankeyData.nodes.length,
    linkCount: sankeyData.links.length,
    nodes: sankeyData.nodes.map(n => ({ name: n.name, depth: n.depth, id: n.id })),
    links: sankeyData.links.map(l => ({ source: l.source, target: l.target, value: l.value })),
  }, null, 2));

  // Debug specific nodes
  const businessIncomeNode = sankeyData.nodes.find(n => n.name.includes('Business Income'));
  const ultaNode = sankeyData.nodes.find(n => n.name === 'Ulta');
  const ultaPaycheckNode = sankeyData.nodes.find(n => n.name === 'Ulta Paycheck');

  console.log('[Sankey] Business Income chain:', JSON.stringify({
    businessIncome: businessIncomeNode,
    ulta: ultaNode,
    ultaPaycheck: ultaPaycheckNode,
    linksInvolvingThese: sankeyData.links.filter(l =>
      l.source.includes('Business') || l.source.includes('Ulta') ||
      l.target.includes('Business') || l.target.includes('Ulta')
    ),
  }, null, 2));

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

  // Create Sankey layout with sankeyLeft to use natural depth order
  const sankeyLayout = sankey<SankeyDataNode, SankeyDataLink>()
    .nodeId((d) => d.id)
    .nodeWidth(20)
    .nodePadding(30) // Increased padding to spread nodes vertically
    .nodeSort(null) // Preserve node order from data
    .nodeAlign(sankeyLeft) // Use left alignment - places nodes at their minimum depth
    .iterations(32) // More iterations for better optimization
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
    const node = d as SankeyNode<SankeyDataNode, SankeyDataLink>;
    const nodeName = node.name || '';
    const nodeValue = formatCurrency(d.value || 0, currency, true);

    // All labels left-aligned in node segments, theme-dependent color with stroke for readability
    const labelX = x0 + 8; // 8px padding from left edge
    const smallFontSize = Math.max(labelFontSize - 2, 8);

    labelGroup.append('text')
      .attr('x', labelX)
      .attr('y', y)
      .attr('dy', '0.35em')
      .attr('text-anchor', 'start')
      .style('font-size', `${smallFontSize}px`)
      .style('font-weight', '400')
      .style('fill', 'var(--ion-text-color)')
      .style('stroke', 'var(--ion-background-color)')
      .style('stroke-width', '3px')
      .style('stroke-linejoin', 'round')
      .style('stroke-linecap', 'round')
      .style('paint-order', 'stroke fill')
      .style('pointer-events', 'none')
      .text(`${nodeName} (${nodeValue})`);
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
