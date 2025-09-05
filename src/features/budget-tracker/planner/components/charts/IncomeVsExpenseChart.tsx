import React, { useMemo } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import ChartWrapper from './ChartWrapper';
import { ItemEvent, ItemEventStatus, Category } from '@/features/budget-tracker/types';
import { NumberUtils } from '@/core/utils/NumberUtils';

interface IncomeVsExpenseChartProps {
  itemEvents: ItemEvent[];
  categories: Category[];
  currency: string;
}

const IncomeVsExpenseChart: React.FC<IncomeVsExpenseChartProps> = ({ itemEvents, categories, currency }) => {
  const chartData = useMemo(() => {
    const monthlyData = new Map<string, { month: string; income: number; expense: number; savings: number }>();
    
    itemEvents
      .filter(event => event.sts !== ItemEventStatus.Deleted)
      .forEach(event => {
        const date = event.dueOn.toDate();
        const monthKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
        const monthName = date.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
        
        if (!monthlyData.has(monthKey)) {
          monthlyData.set(monthKey, { month: monthName, income: 0, expense: 0, savings: 0 });
        }
        
        const monthData = monthlyData.get(monthKey)!;
        const category = categories.find(c => c.id === event.item?.cat);
        const isIncome = category?.typ === 'I';
        const amountInMajorUnits = NumberUtils.currencyToMajorUnits(Math.abs(event.amt), currency);
        
        if (isIncome) {
          monthData.income += amountInMajorUnits;
        } else {
          monthData.expense += amountInMajorUnits;
        }
        monthData.savings = monthData.income - monthData.expense;
      });
    
    return Array.from(monthlyData.values())
      .sort((a, b) => {
        const [aMonth, aYear] = a.month.split(' ');
        const [bMonth, bYear] = b.month.split(' ');
        return new Date(`${aMonth} 1, ${aYear}`).getTime() - new Date(`${bMonth} 1, ${bYear}`).getTime();
      })
      .slice(0, 6); // Show 6 months
  }, [itemEvents, categories]);

  const formatCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(value);
  };

  const formatTooltipCurrency = (value: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency,
    }).format(value);
  };

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      const income = payload.find((p: any) => p.dataKey === 'income')?.value || 0;
      const expense = payload.find((p: any) => p.dataKey === 'expense')?.value || 0;
      const savings = income - expense;
      
      return (
        <div style={{
          backgroundColor: 'var(--ion-background-color)',
          padding: '12px',
          border: '1px solid var(--ion-color-light)',
          borderRadius: '4px',
          boxShadow: '0 2px 8px rgba(0, 0, 0, 0.1)',
        }}>
          <p style={{ margin: 0, fontWeight: 600, marginBottom: '8px' }}>
            {label}
          </p>
          <p style={{ margin: '4px 0', fontSize: '14px', color: '#10b981' }}>
            Income: {formatTooltipCurrency(income)}
          </p>
          <p style={{ margin: '4px 0', fontSize: '14px', color: '#ef4444' }}>
            Expenses: {formatTooltipCurrency(expense)}
          </p>
          <p style={{ 
            margin: '4px 0', 
            fontSize: '14px', 
            fontWeight: 600,
            color: savings >= 0 ? '#10b981' : '#ef4444',
            borderTop: '1px solid var(--ion-color-light)',
            paddingTop: '4px',
            marginTop: '8px'
          }}>
            {savings >= 0 ? 'Savings' : 'Deficit'}: {formatTooltipCurrency(Math.abs(savings))}
          </p>
        </div>
      );
    }
    return null;
  };

  if (!chartData.length) {
    return (
      <div style={{ 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        height: '400px',
        color: 'var(--ion-color-medium)' 
      }}>
        No income or expense data available
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height: '100%' }}>
      <div style={{ marginBottom: '16px' }}>
        <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>Monthly Income vs Expenses</h3>
        <p style={{ margin: '4px 0 0', fontSize: '14px', color: 'var(--ion-color-medium)' }}>
          Track your savings potential
        </p>
      </div>
      
      <ChartWrapper height={400}>
        <BarChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--ion-color-light)" />
          <XAxis 
            dataKey="month" 
            tick={{ fontSize: 12 }}
            stroke="var(--ion-text-color)"
          />
          <YAxis 
            tickFormatter={formatCurrency}
            tick={{ fontSize: 12 }}
            stroke="var(--ion-text-color)"
          />
          <Tooltip content={<CustomTooltip />} />
          <Legend 
            verticalAlign="bottom"
            height={36}
            wrapperStyle={{ fontSize: '14px' }}
          />
          <Bar 
            dataKey="income" 
            name="Income"
            fill="#10b981" 
            radius={[4, 4, 0, 0]}
          />
          <Bar 
            dataKey="expense" 
            name="Expenses"
            fill="#ef4444" 
            radius={[4, 4, 0, 0]}
          />
        </BarChart>
      </ChartWrapper>
    </div>
  );
};

export default IncomeVsExpenseChart;