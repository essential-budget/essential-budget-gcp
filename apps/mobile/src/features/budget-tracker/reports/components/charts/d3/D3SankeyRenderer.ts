import { select } from 'd3-selection';
import {
  sankey,
  sankeyLinkHorizontal,
  sankeyLeft,
  SankeyNode,
  SankeyLink,
} from 'd3-sankey';
import { ItemEvent, Category } from '@my-eb-app/shared/types/budget-tracker';
import {
  NumberUtils,
  type ThemePalette,
  DEFAULT_PALETTE,
  DEFAULT_INCOME_COLOR,
} from '@my-eb-app/shared';
import { calculateDimensions } from './d3ChartUtils';

/**
 * Adjust color brightness by a percentage (-100 to 100)
 * Positive = lighter, Negative = darker
 */
function adjustColorBrightness(hex: string, percent: number): string {
  // Remove # if present
  const cleanHex = hex.replace('#', '');

  // Parse RGB values
  const r = parseInt(cleanHex.substring(0, 2), 16);
  const g = parseInt(cleanHex.substring(2, 4), 16);
  const b = parseInt(cleanHex.substring(4, 6), 16);

  // Adjust each channel
  const adjust = (value: number) => {
    const adjusted = value + Math.round((percent / 100) * 255);
    return Math.max(0, Math.min(255, adjusted));
  };

  const newR = adjust(r);
  const newG = adjust(g);
  const newB = adjust(b);

  // Convert back to hex
  return `#${newR.toString(16).padStart(2, '0')}${newG.toString(16).padStart(2, '0')}${newB.toString(16).padStart(2, '0')}`;
}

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
  displayLevels: DisplayLevels,
  palette: ThemePalette,
): SankeyData {
  const nodes: SankeyDataNode[] = [];
  const links: SankeyDataLink[] = [];

  // Create category lookup map
  const categoryMap = new Map<string, Category>();
  categories.forEach((cat) => {
    if (cat.id) categoryMap.set(cat.id, cat);
  });

  // Use theme palette colors
  // Account colors use the first few palette colors
  const accountColors = palette.pal.slice(0, 4);

  // Income colors use the theme's income color with variations
  const incomeBase = palette.inc;
  const incomeColors = [
    incomeBase,
    adjustColorBrightness(incomeBase, -10),
    adjustColorBrightness(incomeBase, -20),
    adjustColorBrightness(incomeBase, 10),
  ];

  // Category colors use the full theme palette
  const categoryColors = palette.pal;

  const transferColor = '#6b7280'; // gray-500 (neutral)

  // Aggregate all events across all periods
  const allIncomeEvents: ItemEvent[] = [];
  const allExpenseEvents: ItemEvent[] = [];
  const allTransferEvents: ItemEvent[] = [];

  chartData.forEach((period) => {
    allIncomeEvents.push(...period.incomeEvents);
    allExpenseEvents.push(...period.expenseEvents);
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

  // Get hidden accounts from displayLevels
  const hiddenAccountIds = new Set(displayLevels.hiddenAccounts || []);

  // Check if an account's data should be filtered out
  const isAccountHidden = (accountId: string): boolean => {
    return hiddenAccountIds.has(accountId);
  };

  // Categorize all events by account and type
  allIncomeEvents.forEach((event) => {
    // Skip events from hidden accounts
    const accountId = event.item?.account?.id || 'unknown';
    if (isAccountHidden(accountId)) return;

    const accountData = getAccountData(event);
    accountData.incomeEvents.push(event);
    accountData.totalIncome += event.amt || 0;
  });

  allExpenseEvents.forEach((event) => {
    // Skip events from hidden accounts
    const accountId = event.item?.account?.id || 'unknown';
    if (isAccountHidden(accountId)) return;

    const category = categoryMap.get(event.item?.category?.id || '');

    if (category?.typ === 'T') {
      // Transfer event
      const accountData = getAccountData(event);
      accountData.transferOutEvents.push(event);
      accountData.totalTransferOut += event.amt || 0;

      // Track destination account for transfer-in (only if destination is not hidden)
      const destAccountId = event.item?.xfr;
      if (destAccountId && !isAccountHidden(destAccountId)) {
        // Create a synthetic event for the destination account
        const destAccount = accountDataMap.get(destAccountId);
        if (destAccount) {
          destAccount.transferInEvents.push(event);
          destAccount.totalTransferIn += event.amt || 0;
        } else {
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
    const accountColor =
      accountColors[accountColorIndex % accountColors.length];
    accountColorIndex++;

    // LEFT SIDE: Account node
    const accountNodeId = `account-${accountData.accountId}`;
    nodes.push({
      id: accountNodeId,
      name: accountData.accountName,
      color: accountColor,
      depth: 3, // Accounts at depth 3 (middle of the flow)
    });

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
        // Link from account to top-level category
        links.push({
          source: accountNodeId,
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
        if (!nodes.find((n) => n.id === transferNodeId)) {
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

  // Filter nodes and reconnect links based on displayLevels
  const filteredNodes: SankeyDataNode[] = [];
  const nodesToRemove = new Set<string>();

  // Determine which nodes to remove based on displayLevels
  nodes.forEach((node) => {
    const shouldRemove =
      // Income categories (parent) - depth 0
      (!displayLevels.incomeCategories &&
        node.id.startsWith('income-category-') &&
        node.depth === 0) ||
      // Income subcategories - depth 1
      (!displayLevels.incomeSubcategories &&
        node.id.startsWith('income-category-') &&
        node.depth === 1) ||
      // Income items - depth 2
      (!displayLevels.incomeItems && node.id.startsWith('income-item-')) ||
      // Accounts - depth 3
      (!displayLevels.accounts && node.id.startsWith('account-')) ||
      // Expense categories - depth 4 (parent categories only)
      (!displayLevels.expenseCategories &&
        node.id.startsWith('category-') &&
        node.depth === 4) ||
      // Expense subcategories - depth 5
      (!displayLevels.expenseSubcategories &&
        node.id.startsWith('category-') &&
        node.depth === 5) ||
      // Expense items - depth 6
      (!displayLevels.expenseItems && node.id.startsWith('item-'));

    if (shouldRemove) {
      nodesToRemove.add(node.id);
    } else {
      filteredNodes.push(node);
    }
  });

  // Reconnect links: bypass removed nodes
  // Build a map of node connections for link rewiring
  const filteredLinks: SankeyDataLink[] = [];

  if (nodesToRemove.size > 0) {
    // Build adjacency maps
    const outgoingLinks = new Map<string, SankeyDataLink[]>();
    const incomingLinks = new Map<string, SankeyDataLink[]>();

    links.forEach((link) => {
      if (!outgoingLinks.has(link.source)) outgoingLinks.set(link.source, []);
      if (!incomingLinks.has(link.target)) incomingLinks.set(link.target, []);
      outgoingLinks.get(link.source)!.push(link);
      incomingLinks.get(link.target)!.push(link);
    });

    // For each link, check if source or target is removed
    // If source is removed, find its incoming links and reconnect
    // If target is removed, find its outgoing links and reconnect
    const processedLinks = new Set<string>();

    const findNextValidTarget = (
      nodeId: string,
      visited: Set<string>,
    ): string | null => {
      if (visited.has(nodeId)) return null;
      visited.add(nodeId);

      if (!nodesToRemove.has(nodeId)) return nodeId;

      // Node is removed, find its outgoing links
      const outgoing = outgoingLinks.get(nodeId) || [];
      for (const link of outgoing) {
        const result = findNextValidTarget(link.target, visited);
        if (result) return result;
      }
      return null;
    };

    const findPrevValidSource = (
      nodeId: string,
      visited: Set<string>,
    ): string | null => {
      if (visited.has(nodeId)) return null;
      visited.add(nodeId);

      if (!nodesToRemove.has(nodeId)) return nodeId;

      // Node is removed, find its incoming links
      const incoming = incomingLinks.get(nodeId) || [];
      for (const link of incoming) {
        const result = findPrevValidSource(link.source, visited);
        if (result) return result;
      }
      return null;
    };

    links.forEach((link) => {
      const sourceRemoved = nodesToRemove.has(link.source);
      const targetRemoved = nodesToRemove.has(link.target);

      if (!sourceRemoved && !targetRemoved) {
        // Both nodes exist, keep link as is
        filteredLinks.push(link);
      } else if (sourceRemoved && !targetRemoved) {
        // Find valid source
        const newSource = findPrevValidSource(link.source, new Set());
        if (newSource) {
          const linkKey = `${newSource}->${link.target}`;
          if (!processedLinks.has(linkKey)) {
            processedLinks.add(linkKey);
            filteredLinks.push({
              ...link,
              source: newSource,
            });
          }
        }
      } else if (!sourceRemoved && targetRemoved) {
        // Find valid target
        const newTarget = findNextValidTarget(link.target, new Set());
        if (newTarget) {
          const linkKey = `${link.source}->${newTarget}`;
          if (!processedLinks.has(linkKey)) {
            processedLinks.add(linkKey);
            filteredLinks.push({
              ...link,
              target: newTarget,
            });
          }
        }
      }
      // If both removed, link is dropped
    });
  } else {
    // No filtering needed
    filteredLinks.push(...links);
  }

  return { nodes: filteredNodes, links: filteredLinks };
}

interface DisplayLevels {
  incomeCategories: boolean;
  incomeSubcategories: boolean;
  incomeItems: boolean;
  accounts: boolean;
  expenseCategories: boolean;
  expenseSubcategories: boolean;
  expenseItems: boolean;
  hiddenAccounts?: string[];
}

interface RenderSankeyChartOptions {
  svgElement: SVGSVGElement;
  chartData: ChartDataPoint[];
  categories: Category[];
  currency: string;
  width: number;
  height: number;
  fontSize: number;
  /** Show labels on inner (non-root, non-leaf) nodes (default: true) */
  showInnerLabels?: boolean;
  showAmounts?: boolean;
  /** Show percentages relative to total at same depth level */
  showPercentages?: boolean;
  /** Number of decimal places for percentages (0-4, default: 1) */
  percentDecimals?: number;
  displayLevels?: DisplayLevels;
  onLinkHover?: (link: SankeyDataLink | null) => void;
  onNodeHover?: (node: SankeyDataNode | null) => void;
  hoveredEventId?: string | null;
  palette?: ThemePalette;
  /** Horizontal spacing per column in pixels (default: 120) */
  columnSpacing?: number;
  /** Width of node rectangles in pixels (default: 20) */
  nodeWidth?: number;
  /** Vertical padding between nodes in pixels (default: 30) */
  nodePadding?: number;
}

export interface SankeyChartElements {
  nodes: any;
  links: any;
  graph: {
    nodes: SankeyNode<SankeyDataNode, SankeyDataLink>[];
    links: SankeyLink<SankeyDataNode, SankeyDataLink>[];
  };
  effectiveWidth: number;
  effectiveHeight: number;
}

/**
 * Render a Sankey diagram showing cash flow from income categories through net to expense categories
 */
export function renderSankeyChart(
  options: RenderSankeyChartOptions,
): SankeyChartElements | null {
  const {
    svgElement,
    chartData,
    categories,
    currency,
    height,
    fontSize,
    showInnerLabels = true,
    showAmounts = false,
    showPercentages = true,
    percentDecimals = 1,
    displayLevels = {
      incomeCategories: true,
      incomeSubcategories: true,
      incomeItems: true,
      accounts: true,
      expenseCategories: true,
      expenseSubcategories: true,
      expenseItems: true,
    },
    onLinkHover,
    onNodeHover,
    hoveredEventId,
    palette = { pal: DEFAULT_PALETTE, inc: DEFAULT_INCOME_COLOR },
    columnSpacing = 120,
    nodeWidth: nodeWidthOption = 20,
    nodePadding: nodePaddingOption = 30,
  } = options;

  // Helper to format percentage with configurable decimals and "<X%" for tiny values
  const formatPercentage = (value: number, total: number): string => {
    if (total === 0) return '0%';
    const rawPercent = (value / total) * 100;

    // Determine the minimum displayable percentage based on decimal places
    // e.g., 0 decimals → min 1%, 1 decimal → min 0.1%, etc.
    const minDisplayable = 1 / Math.pow(10, percentDecimals);

    // If value is non-zero but rounds to less than minimum, show "<X%"
    if (rawPercent > 0 && rawPercent < minDisplayable) {
      return `<${minDisplayable}%`;
    }

    // Otherwise, round to the specified decimal places
    const rounded = rawPercent.toFixed(percentDecimals);
    return `${rounded}%`;
  };

  const svg = select(svgElement);

  // Clear previous content
  svg.selectAll('*').remove();

  if (chartData.length === 0) {
    return null;
  }

  // Build Sankey data
  const sankeyData = buildSankeyData(
    chartData,
    categories,
    displayLevels,
    palette,
  );

  // If there are no links (no income AND no expenses), can't show a flow diagram
  if (sankeyData.links.length === 0) {
    return null;
  }

  // Sanity check - should always have at least Available Funds node
  if (sankeyData.nodes.length === 0) {
    return null;
  }

  // Measure actual label widths by creating temporary text elements
  // (svg already cleared above)

  // Use the fontSize directly - it's already scaled for accessibility via getScaledChartFonts()
  const labelFontSize = Math.max(fontSize, 10);

  // Create a temporary group for measuring text
  const measureGroup = svg.append('g').attr('class', 'measure-group');

  // Calculate the value string for each node (for amount display)
  const getNodeValueString = (node: SankeyDataNode): string => {
    // We need to find the total value for this node from links
    const nodeLinks = sankeyData.links.filter(
      (l) => l.source === node.id || l.target === node.id,
    );
    const totalValue = nodeLinks.reduce((sum, l) => sum + l.value, 0);
    return NumberUtils.formatCurrency(totalValue, currency);
  };

  // Calculate totals per depth level for percentage calculations
  // Note: We'll recalculate this after graph computation for accurate values
  const getDepthTotals = (
    nodes: SankeyNode<SankeyDataNode, SankeyDataLink>[],
  ): Map<number, number> => {
    const depthTotals = new Map<number, number>();
    nodes.forEach((node) => {
      const depth = node.depth ?? 0;
      const value = node.value || 0;
      depthTotals.set(depth, (depthTotals.get(depth) || 0) + value);
    });
    return depthTotals;
  };

  // Measure each label's actual rendered width
  // For measurement, assume worst case with both amounts and percentages
  let maxLabelWidth = 0;

  // Worst-case percentage string based on decimal places (e.g., "<0.0001%" for 4 decimals)
  const worstCasePercent =
    percentDecimals > 0
      ? `<0.${'0'.repeat(percentDecimals - 1)}1%`
      : '100%';

  sankeyData.nodes.forEach((node) => {
    const nodeName = node.name || '';
    // Build the label text for measurement - include both if either is enabled
    let labelText = nodeName;
    const parts: string[] = [];
    if (showAmounts) {
      parts.push(getNodeValueString(node));
    }
    if (showPercentages) {
      parts.push(worstCasePercent);
    }
    if (parts.length > 0) {
      labelText = `${nodeName} (${parts.join(' · ')})`;
    }

    const textEl = measureGroup
      .append('text')
      .attr('font-size', `${labelFontSize}px`)
      .attr('font-family', 'inherit')
      .text(labelText);

    const textWidth =
      (textEl.node() as SVGTextElement)?.getComputedTextLength() || 0;
    maxLabelWidth = Math.max(maxLabelWidth, textWidth);
  });

  // Remove measurement group
  measureGroup.remove();

  // Add padding to the measured width
  const labelPadding = 15;
  const measuredLabelWidth = maxLabelWidth + labelPadding;

  // Left margin only needs space for "Income" label, not the full measured width
  const margins = {
    top: 30,
    right: measuredLabelWidth,
    bottom: 30,
    left: 60, // Fixed small margin for left-side labels
  };

  // Calculate dynamic minimum dimensions based on content
  // Count nodes by depth to determine number of columns and max nodes per column
  const nodesByDepth = new Map<number, number>();
  sankeyData.nodes.forEach((node) => {
    const depth = node.depth ?? 0;
    nodesByDepth.set(depth, (nodesByDepth.get(depth) || 0) + 1);
  });

  // Calculate inner width based on column spacing setting
  // This directly controls the spacing - not just a minimum
  const numColumns = nodesByDepth.size || 4;
  const desiredInnerWidth = numColumns * columnSpacing;
  const desiredWidth = margins.left + margins.right + desiredInnerWidth;

  // Minimum inner height: prevent label overlap
  // Each node needs at least labelFontSize height + nodePadding spacing
  const maxNodesInColumn = Math.max(...nodesByDepth.values(), 1);
  const minNodeHeight = (labelFontSize + 4) * 0.5; // 50% smaller vertical height per node
  const minInnerHeight =
    maxNodesInColumn * minNodeHeight + (maxNodesInColumn - 1) * nodePaddingOption;
  const minHeight = margins.top + margins.bottom + minInnerHeight;

  // Use desired width from column spacing, height uses max of provided or minimum
  const effectiveWidth = desiredWidth;
  const effectiveHeight = Math.max(height, minHeight);

  const dims = calculateDimensions(effectiveWidth, effectiveHeight, margins);

  // Create Sankey layout with sankeyLeft to use natural depth order
  const sankeyLayout = sankey<SankeyDataNode, SankeyDataLink>()
    .nodeId((d) => d.id)
    .nodeWidth(nodeWidthOption)
    .nodePadding(nodePaddingOption)
    // No nodeSort() - preserves natural node order from data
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
    const sourceNode = link.source as SankeyNode<
      SankeyDataNode,
      SankeyDataLink
    >;
    const targetNode = link.target as SankeyNode<
      SankeyDataNode,
      SankeyDataLink
    >;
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
    .attr('stroke', (_, i) => `url(#gradient-${i})`)
    .attr('stroke-width', (d) => Math.max(1, d.width || 0))
    .attr('fill', 'none')
    .attr('opacity', 0.6) // Softer, more translucent like the example
    .style('cursor', 'pointer')
    .on('mouseenter', function (_, d) {
      // Highlight link - no size change, just opacity
      select(this).attr('opacity', 0.85);

      onLinkHover?.(d as unknown as SankeyDataLink);
    })
    .on('mouseleave', function () {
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
    .on('mouseenter', function (_, d) {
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
  // Font sizes already calculated above for text measurement

  const labelGroup = g.append('g').attr('class', 'sankey-labels');

  // Calculate depth totals for percentage display
  const depthTotals = getDepthTotals(graph.nodes);

  // Build sets of nodes that have incoming/outgoing links to identify root/leaf nodes
  const nodesWithOutgoing = new Set<SankeyNode<SankeyDataNode, SankeyDataLink>>();
  const nodesWithIncoming = new Set<SankeyNode<SankeyDataNode, SankeyDataLink>>();
  graph.links.forEach((link) => {
    nodesWithOutgoing.add(link.source as SankeyNode<SankeyDataNode, SankeyDataLink>);
    nodesWithIncoming.add(link.target as SankeyNode<SankeyDataNode, SankeyDataLink>);
  });

  graph.nodes.forEach((d) => {
    const x0 = d.x0 || 0;
    const y0 = d.y0 || 0;
    const y1 = d.y1 || 0;
    const y = (y0 + y1) / 2;
    const node = d as SankeyNode<SankeyDataNode, SankeyDataLink>;
    const nodeName = node.name || '';
    const nodeValue = d.value || 0;
    const formattedValue = NumberUtils.formatCurrency(nodeValue, currency);

    // Calculate percentage relative to total at same depth level
    const nodeDepth = node.depth ?? 0;
    const depthTotal = depthTotals.get(nodeDepth) || 0;
    const percentageStr = formatPercentage(nodeValue, depthTotal);

    // Determine if this is a root (no incoming) or leaf (no outgoing) node
    const isRoot = !nodesWithIncoming.has(node);
    const isLeaf = !nodesWithOutgoing.has(node);
    const isInner = !isRoot && !isLeaf;

    // Skip inner node labels if showInnerLabels is false
    if (isInner && !showInnerLabels) {
      return;
    }

    // All labels left-aligned in node segments, theme-dependent color with stroke for readability
    const labelX = x0 + 8; // 8px padding from left edge

    // Build label text based on display options
    let labelText = nodeName;
    const parts: string[] = [];
    if (showAmounts) {
      parts.push(formattedValue);
    }
    if (showPercentages) {
      parts.push(percentageStr);
    }
    if (parts.length > 0) {
      labelText = `${nodeName} (${parts.join(' · ')})`;
    }

    labelGroup
      .append('text')
      .attr('x', labelX)
      .attr('y', y)
      .attr('dy', '0.35em')
      .attr('text-anchor', 'start')
      .style('font-size', `${labelFontSize}px`)
      .style('font-weight', '400')
      .style('fill', 'var(--ion-text-color)')
      .style('stroke', 'var(--ion-background-color)')
      .style('stroke-width', '3px')
      .style('stroke-linejoin', 'round')
      .style('stroke-linecap', 'round')
      .style('paint-order', 'stroke fill')
      .style('pointer-events', 'none')
      .text(labelText);
  });

  // Handle legend hover highlighting
  if (hoveredEventId) {
    // Find which link/node contains this event
    let foundInLink: SankeyLink<SankeyDataNode, SankeyDataLink> | null = null;

    // Search through links for the event
    graph.links.forEach((link) => {
      const linkData = link as unknown as SankeyDataLink;
      if (linkData.events?.some((e) => e.id === hoveredEventId)) {
        foundInLink = link;
      }
    });

    if (foundInLink) {
      // Dim all links except the hovered one
      links.attr('opacity', (d: any) => (d === foundInLink ? 0.85 : 0.2));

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

  return {
    nodes,
    links,
    graph,
    effectiveWidth,
    effectiveHeight,
  };
}
