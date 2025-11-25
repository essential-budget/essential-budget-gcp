import React from 'react';
import { Activity, PieChart, DollarSign, Calendar, BarChart3, GitBranch } from 'lucide-react';

export interface ChartType {
  id: string;
  name: string;
  icon: React.ReactNode;
  description: string;
  children?: ChartType[];
}

export const chartTypes: ChartType[] = [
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
    description: 'All expenses (paid & unpaid) by category',
  },
  {
    id: 'unpaid-expenses',
    name: 'Unpaid Expenses',
    icon: <Calendar size={20} />,
    description: 'Expenses not yet paid',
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
];
