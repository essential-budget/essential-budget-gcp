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
    name: 'Category Breakdown',
    icon: <PieChart size={20} />,
    description: 'See spending by category',
  },
  {
    id: 'upcoming-bills',
    name: 'Upcoming Expenses',
    icon: <Calendar size={20} />,
    description: 'Expenses that are coming due',
  },
  {
    id: 'cashflow',
    name: 'Cash Flow Analysis',
    icon: <Activity size={20} />,
    description: 'Track money in vs out over time',
  },
];