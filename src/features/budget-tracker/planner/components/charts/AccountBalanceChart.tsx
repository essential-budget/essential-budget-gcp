import React, { useMemo, useState } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import ChartWrapper from './ChartWrapper';
import { ItemEvent, ItemEventStatus, Account, Category } from '@/features/budget-tracker/types';
import { NumberUtils } from '@/core/utils/NumberUtils';

interface AccountBalanceChartProps {
  itemEvents: ItemEvent[];
  accounts: Account[];
  categories: Category[];
  currency: string;
}

const AccountBalanceChart: React.FC<AccountBalanceChartProps> = ({ itemEvents, accounts, categories, currency }) => {
  const [hiddenLines, setHiddenLines] = useState<Set<string>>(new Set());

  const chartData = useMemo(() => {
    const sortedEvents = [...itemEvents]
      .filter(event => event.sts !== ItemEventStatus.Deleted)
      .sort((a, b) => a.dueOn.toDate().getTime() - b.dueOn.toDate().getTime());

    const dailyBalances = new Map<string, any>();
    const accountBalances = new Map<string, number>();

    // Initialize account balances (convert from minor to major units)
    accounts.forEach(account => {
      const balanceInMajorUnits = NumberUtils.currencyToMajorUnits(account.bal || 0, currency);
      accountBalances.set(account.nm, balanceInMajorUnits);
    });

    sortedEvents.forEach(event => {
      const date = event.dueOn.toDate();
      const dateKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      
      // Update account balance
      const accountName = accounts.find(a => a.id === event.item?.act)?.nm || 'Default';
      const currentBalance = accountBalances.get(accountName) || 0;
      const category = categories.find(c => c.id === event.item?.cat);
      const isIncome = category?.typ === 'I';
      const amountInMajorUnits = NumberUtils.currencyToMajorUnits(Math.abs(event.amt), currency);
      const newBalance = isIncome ? currentBalance + amountInMajorUnits : currentBalance - amountInMajorUnits;
      accountBalances.set(accountName, newBalance);

      // Create daily snapshot
      if (!dailyBalances.has(dateKey)) {
        const balanceSnapshot: any = { 
          date: new Date(dateKey).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
        };
        accounts.forEach(account => {
          balanceSnapshot[account.nm] = accountBalances.get(account.nm) || 0;
        });
        balanceSnapshot.total = Array.from(accountBalances.values()).reduce((sum, bal) => sum + bal, 0);
        dailyBalances.set(dateKey, balanceSnapshot);
      } else {
        const snapshot = dailyBalances.get(dateKey)!;
        accounts.forEach(account => {
          snapshot[account.nm] = accountBalances.get(account.nm) || 0;
        });
        snapshot.total = Array.from(accountBalances.values()).reduce((sum, bal) => sum + bal, 0);
      }
    });

    return Array.from(dailyBalances.values()).slice(0, 30); // Show next 30 days
  }, [itemEvents, accounts, categories]);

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
      const visiblePayload = payload.filter((p: any) => !hiddenLines.has(p.dataKey));
      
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
          {visiblePayload.map((entry: any, index: number) => (
            <p key={index} style={{ margin: '4px 0', fontSize: '14px', color: entry.stroke }}>
              {entry.name}: {formatTooltipCurrency(entry.value)}
            </p>
          ))}
        </div>
      );
    }
    return null;
  };

  const handleLegendClick = (data: any) => {
    const dataKey = data.dataKey;
    setHiddenLines(prev => {
      const newSet = new Set(prev);
      if (newSet.has(dataKey)) {
        newSet.delete(dataKey);
      } else {
        newSet.add(dataKey);
      }
      return newSet;
    });
  };

  const accountColors = ['#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899'];

  if (!chartData.length) {
    return (
      <div style={{ 
        display: 'flex', 
        alignItems: 'center', 
        justifyContent: 'center', 
        height: '400px',
        color: 'var(--ion-color-medium)' 
      }}>
        No balance data available
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height: '100%' }}>
      <div style={{ marginBottom: '16px' }}>
        <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 600 }}>Account Balance Projections</h3>
        <p style={{ margin: '4px 0 0', fontSize: '14px', color: 'var(--ion-color-medium)' }}>
          30-day balance forecast
        </p>
      </div>
      
      <ChartWrapper height={400}>
        <LineChart data={chartData}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--ion-color-light)" />
          <XAxis 
            dataKey="date" 
            tick={{ fontSize: 11 }}
            angle={chartData.length > 15 ? -45 : 0}
            textAnchor={chartData.length > 15 ? 'end' : 'middle'}
            height={chartData.length > 15 ? 70 : 30}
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
            onClick={handleLegendClick}
            onMouseEnter={(e: any) => {
              e.target.style.cursor = 'pointer';
            }}
            onMouseLeave={(e: any) => {
              e.target.style.cursor = 'default';
            }}
          />
          
          <Line 
            type="monotone"
            dataKey="total" 
            name="Total Balance"
            stroke="#3b82f6" 
            strokeWidth={3}
            dot={{ r: 3 }}
            activeDot={{ r: 5 }}
            hide={hiddenLines.has('total')}
            strokeOpacity={hiddenLines.has('total') ? 0.3 : 1}
          />
          
          {accounts.slice(0, 5).map((account, index) => (
            <Line
              key={account.id}
              type="monotone"
              dataKey={account.nm}
              name={account.nm}
              stroke={accountColors[index % accountColors.length]}
              strokeWidth={2}
              dot={{ r: 2 }}
              activeDot={{ r: 4 }}
              hide={hiddenLines.has(account.nm)}
              strokeOpacity={hiddenLines.has(account.nm) ? 0.3 : 1}
            />
          ))}
        </LineChart>
      </ChartWrapper>
    </div>
  );
};

export default AccountBalanceChart;