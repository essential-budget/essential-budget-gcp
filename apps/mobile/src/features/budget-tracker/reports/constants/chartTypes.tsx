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
  /**
   * Set at display time (never in the catalog below) when the report cannot be
   * opened yet: the reports menu renders it greyed out and unselectable instead
   * of hiding it, so a user still sees the report exists.
   */
  disabled?: boolean;
  /** Why it is disabled, shown under the report's description. */
  disabledNote?: string;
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

/** Shown in place of a gated report's description. */
export const BUDGET_REPORT_GATE_NOTE = 'Needs accounts, categories, and flows';

/**
 * Mark the reports that read budget structure as unselectable when the budget
 * has none (owner, 2026-08-07). The Reports TAB is always reachable, because the
 * receipt reports read only scanned receipts; the gate belongs on the individual
 * reports that cannot work yet.
 *
 * Gated reports stay in the list rather than disappearing: a receipts-only user
 * should still see what Reports contains, and the note says what unlocks it.
 * Returns the input untouched when the structure is there, so the normal case
 * allocates nothing.
 */
export function gateBudgetReports(
  charts: ChartType[],
  hasBudgetStructure: boolean,
): ChartType[] {
  if (hasBudgetStructure) return charts;
  const gate = (chart: ChartType): ChartType =>
    isReceiptReport(chart.id)
      ? chart
      : { ...chart, disabled: true, disabledNote: BUDGET_REPORT_GATE_NOTE };
  return charts.map((chart) => {
    if (!chart.children) return gate(chart);
    const children = chart.children.map(gate);
    // A group heading dims only when EVERY report under it is gated (Cash Flow
    // Analysis), so a bright heading never sits above greyed-out rows. The
    // Receipts group keeps its normal heading, since its reports all work.
    const allGated = children.every((child) => child.disabled);
    return allGated
      ? { ...chart, children, disabled: true }
      : { ...chart, children };
  });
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
        name: 'Cash Flow Bar Chart',
        icon: <BarChart3 size={18} />,
        description: 'Income vs expenses over time',
      },
      {
        id: 'cashflow-sankey',
        name: 'Cash Flow Diagram',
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
