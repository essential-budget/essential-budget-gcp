import React from 'react';
import {
  Activity,
  PieChart,
  DollarSign,
  Calendar,
  BarChart3,
  GitBranch,
  RefreshCw,
  Gauge,
  Receipt,
  LineChart,
  PiggyBank,
  MapPin,
  Sparkles,
} from 'lucide-react';

export interface ChartType {
  id: string;
  name: string;
  icon: React.ReactNode;
  description: string;
  children?: ChartType[];
}

/** The receipt reports (reports rebuild): Overview, Spending, Price History,
 * Stores & Savings, Area Prices, and the Year/Month recap. Non-temporal (no
 * budget period navigator) and independent of budget events, so ChartsPage
 * treats them like Subscriptions. Area Prices is the community report (what
 * shoppers in your area pay); personal community overlays also live inside
 * Price History and Stores & Savings. */
export const RECEIPT_REPORT_IDS: string[] = [
  'insights',
  'receipt-spending',
  'receipt-prices',
  'receipt-stores',
  'receipt-area',
  'receipt-recap',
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
    description:
      'What your scanned receipts say about your spending and prices',
    children: [
      {
        id: 'insights',
        name: 'Overview',
        icon: <Gauge size={18} />,
        description:
          'This month at a glance: spending, price trend, savings, and recaps',
      },
      {
        id: 'receipt-spending',
        name: 'Spending',
        icon: <BarChart3 size={18} />,
        description:
          'Monthly receipt spending, split by department or by store',
      },
      {
        id: 'receipt-prices',
        name: 'Price History',
        icon: <LineChart size={18} />,
        description:
          'What you actually paid for each product over time, per unit',
      },
      {
        id: 'receipt-stores',
        name: 'Stores & Savings',
        icon: <PiggyBank size={18} />,
        description:
          'Where each product is cheapest, and what switching could save',
      },
      {
        id: 'receipt-area',
        name: 'Area Prices',
        icon: <MapPin size={18} />,
        description:
          'What shoppers in your ZIP code, city, state, or country pay',
      },
      {
        id: 'receipt-recap',
        name: 'Recaps',
        icon: <Sparkles size={18} />,
        description:
          'Your shareable month and year recaps, one period at a time',
      },
    ],
  },
];

/**
 * Report-id migration: map saved or bookmarked ids of removed reports forward
 * so they never render a blank body. 'top-products' was folded into Insights
 * (Plan 2 2.0b); the reports rebuild folded the four community charts into
 * Price History ('community-trend') and Stores & Savings (the rest).
 * Pass-through for everything else (including undefined).
 */
export function migrateReportId(
  id: string | null | undefined,
): string | null | undefined {
  switch (id) {
    case 'top-products':
      return 'insights';
    case 'community-trend':
      return 'receipt-prices';
    case 'community-savings':
    case 'community-stores':
    case 'community-basket':
      return 'receipt-stores';
    default:
      return id;
  }
}
