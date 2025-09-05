import React, { useMemo } from 'react';
import { ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import ChartWrapper from './ChartWrapper';
import { ItemEvent, ItemEventStatus, Category } from '@/features/budget-tracker/types';
import { NumberUtils } from '@/core/utils/NumberUtils';

interface CashFlowChartProps {
  itemEvents: ItemEvent[];
  categories: Category[];
  currency: string;
}

const CashFlowChart: React.FC<CashFlowChartProps> = ({ itemEvents, categories, currency }) => {
  const chartData = useMemo(() => {
    const groupedByDate = new Map<string, { date: string; income: number; expense: number; net: number }>();
    
    itemEvents
      .filter(event => event.sts !== ItemEventStatus.Deleted)
      .forEach(event => {
        const date = event.dueOn.toDate();
        const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        
        if (!groupedByDate.has(dateKey)) {
          groupedByDate.set(dateKey, { date: dateKey, income: 0, expense: 0, net: 0 });
        }
        
        const dayData = groupedByDate.get(dateKey)!;
        const category = categories.find(c => c.id === event.item?.cat);
        const isIncome = category?.typ === 'I';
        const amountInMajorUnits = NumberUtils.currencyToMajorUnits(Math.abs(event.amt), currency);
        
        if (isIncome) {
          dayData.income += amountInMajorUnits;
        } else {
          dayData.expense += amountInMajorUnits;
        }
        dayData.net = dayData.income - dayData.expense;
      });
    
    const dailyData = Array.from(groupedByDate.values())
      .sort((a, b) => a.date.localeCompare(b.date));

    // If more than 30 days of data, aggregate into weeks
    if (dailyData.length > 30) {
      const weeklyData = [];
      
      for (let i = 0; i < Math.min(dailyData.length, 90); i += 7) {
        const weekDays = dailyData.slice(i, i + 7);
        if (weekDays.length === 0) break;
        
        const weekStart = new Date(weekDays[0].date);
        const weekLabel = weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        
        weeklyData.push({
          date: `Week of ${weekLabel}`,
          income: weekDays.reduce((sum, day) => sum + day.income, 0),
          expense: weekDays.reduce((sum, day) => sum + day.expense, 0),
          net: weekDays.reduce((sum, day) => sum + day.net, 0),
        });
      }
      return weeklyData.slice(0, 12); // Show up to 12 weeks
    }

    // For daily data, format the date for display
    return dailyData.slice(0, 30).map(item => ({
      ...item,
      date: new Date(item.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
    }));
  }, [itemEvents, categories]);

  const isWeekly = chartData.length > 0 && chartData[0].date.includes('Week');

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
      const net = payload.find((p: any) => p.dataKey === 'net')?.value || 0;
      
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
            color: net >= 0 ? '#3b82f6' : '#ef4444',
            borderTop: '1px solid var(--ion-color-light)',
            paddingTop: '4px',
            marginTop: '8px'
          }}>
            Net Flow: {formatTooltipCurrency(net)}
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
        No cash flow data available
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height: '100%' }}>
      <div style={{ marginBottom: '16px' }}>
        <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>
          {isWeekly ? 'Cash Flow Forecast (Weekly)' : '30-Day Cash Flow Forecast'}
        </h3>
        <p style={{ margin: '4px 0 0', fontSize: '14px', color: 'var(--ion-color-medium)' }}>
          {isWeekly ? 'Weekly aggregated income vs expenses' : 'Income vs Expenses with Net Flow'}
        </p>
      </div>
      
      <ChartWrapper height={400}>
        <ComposedChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--ion-color-light)" />
          <XAxis 
            dataKey="date" 
            tick={{ fontSize: 11 }}
            angle={chartData.length > 10 ? -45 : 0}
            textAnchor={chartData.length > 10 ? 'end' : 'middle'}
            height={chartData.length > 10 ? 70 : 30}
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
          <Line 
            type="monotone"
            dataKey="net" 
            name="Net Flow"
            stroke="#3b82f6" 
            strokeWidth={2}
            dot={{ fill: '#3b82f6', r: 3 }}
            activeDot={{ r: 5 }}
          />
        </ComposedChart>
      </ChartWrapper>
    </div>
  );
};

export default CashFlowChart;