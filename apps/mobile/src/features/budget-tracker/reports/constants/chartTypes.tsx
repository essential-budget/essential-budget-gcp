import React from 'react';
import { Activity, PieChart, DollarSign, Calendar } from 'lucide-react';

export interface ChartType {
  id: string;
  name: string;
  icon: React.ReactNode;
  description: string;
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
  },
];
