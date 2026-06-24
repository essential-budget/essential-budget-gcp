import React from 'react';
import {
  Activity,
  PieChart,
  DollarSign,
  Calendar,
  BarChart3,
  GitBranch,
  RefreshCw,
  TrendingUp,
  Receipt,
  LineChart,
  PiggyBank,
  LayoutGrid,
  ShoppingBasket,
} from 'lucide-react';

export interface ChartType {
  id: string;
  name: string;
  icon: React.ReactNode;
  description: string;
  children?: ChartType[];
}

/** The community (Shared Receipts) chart reports, grouped under Receipts. Each
 * is a top-level report with its own ChartLayout host; the sharing gate is
 * handled inside each chart. */
export const COMMUNITY_REPORT_IDS = [
  'community-trend',
  'community-savings',
  'community-stores',
  'community-basket',
] as const;

/** Every receipt-derived report (personal insights + the community charts).
 * These are non-temporal (no budget period navigator) and do not depend on
 * budget events, so ChartsPage treats them like Subscriptions. */
export const RECEIPT_REPORT_IDS: string[] = [
  'insights',
  ...COMMUNITY_REPORT_IDS,
];

export function isReceiptReport(id: string): boolean {
  return RECEIPT_REPORT_IDS.includes(id);
}

export const chartTypes: ChartType[] = [
  {
    id: 'subscriptions',
    name: 'Subscriptions',
    icon: <RefreshCw size={20} />,
    description: 'Detected recurring charges from your bank',
  },
  {
    id: 'account-balance',
    name: 'Account Balances',
    icon: <DollarSign size={20} />,
    description: 'Track account balance trends',
  },
  {
    id: 'category',
    name: 'All Expenses by Category',
    icon: <PieChart size={20} />,
    description: 'All expenses (resolved & unresolved) by category',
  },
  {
    id: 'unresolved-expenses',
    name: 'Unresolved Expenses',
    icon: <Calendar size={20} />,
    description: 'Expenses not yet resolved',
  },
  {
    id: 'cashflow',
    name: 'Cash Flow Analysis',
    icon: <Activity size={20} />,
    description: 'Track money in vs out over time',
    children: [
      {
        id: 'cashflow-bars',
        name: 'Bar Chart',
        icon: <BarChart3 size={18} />,
        description: 'Income vs expenses over time',
      },
      {
        id: 'cashflow-sankey',
        name: 'Flow Diagram',
        icon: <GitBranch size={18} />,
        description: 'Visualize money flow',
      },
    ],
  },
  {
    id: 'receipts',
    name: 'Receipts',
    icon: <Receipt size={20} />,
    description: 'Insights from your scanned receipts and your community',
    children: [
      {
        id: 'insights',
        name: 'Insights',
        icon: <TrendingUp size={18} />,
        description:
          'Your grocery inflation, price watch, and savings, from scanned receipts',
      },
      {
        id: 'community-trend',
        name: 'You vs your area',
        icon: <LineChart size={18} />,
        description:
          'Your price for a product over time against the community median',
      },
      {
        id: 'community-savings',
        name: 'Savings Finder',
        icon: <PiggyBank size={18} />,
        description: 'Where you overpay vs your area, sized by what you spend',
      },
      {
        id: 'community-stores',
        name: 'Store cheat-sheet',
        icon: <LayoutGrid size={18} />,
        description: 'Which of your stores is cheapest for each product',
      },
      {
        id: 'community-basket',
        name: 'Basket vs area',
        icon: <ShoppingBasket size={18} />,
        description:
          'Your whole basket against the area, as a yearly over/under',
      },
    ],
  },
];

/**
 * Report-id migration: the standalone 'top-products' report was folded into the
 * Insights report (Plan 2 2.0b). Map a saved or bookmarked id forward so it
 * never resolves to a removed report and renders a blank body. Pass-through for
 * everything else (including undefined).
 */
export function migrateReportId(
  id: string | null | undefined,
): string | null | undefined {
  return id === 'top-products' ? 'insights' : id;
}
