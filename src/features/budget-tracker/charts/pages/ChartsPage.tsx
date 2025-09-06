import React, { useState, useEffect } from 'react';
import {
  IonPage,
  IonContent,
  IonText,
  IonIcon,
} from '@ionic/react';
import { barChart, analytics } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { GridItemEvent, ItemEvent, Account, Category, Budget } from '@/features/budget-tracker/types';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import CashFlowChart from '@/features/budget-tracker/planner/components/charts/CashFlowChart';
import CategoryBreakdownChart from '@/features/budget-tracker/planner/components/charts/CategoryBreakdownChart';
import AccountBalanceChart from '@/features/budget-tracker/planner/components/charts/AccountBalanceChart';
import UpcomingBillsChart from '@/features/budget-tracker/planner/components/charts/UpcomingBillsChart';
import ChartToolbar from '../components/ChartToolbar';
import './ChartsPage.scss';

const ChartsPage: React.FC = () => {
  const { budgetTrackerService } = useApp();
  const [selectedChart, setSelectedChart] = useState<string>('cashflow');
  const [itemEvents, setItemEvents] = useState<GridItemEvent[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  const [currency, setCurrency] = useState<string>('USD');

  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.itemEvents$.subscribe({
        next: (events) => {
          if (events) {
            setItemEvents(events);
          }
        },
        error: (error) => console.error('Error subscribing to item events:', error),
      }),
      budgetTrackerService.accounts$.subscribe({
        next: (accts) => {
          if (accts) {
            setAccounts(accts);
          }
        },
        error: (error) => console.error('Error subscribing to accounts:', error),
      }),
      budgetTrackerService.categories$.subscribe({
        next: (cats) => {
          if (cats) {
            setCategories(cats);
          }
        },
        error: (error) => console.error('Error subscribing to categories:', error),
      }),
      budgetTrackerService.selectedBudget$.subscribe({
        next: (budget) => {
          setSelectedBudget(budget);
          if (budget?.cur) {
            setCurrency(budget.cur);
          }
        },
        error: (error) => console.error('Error subscribing to selected budget:', error),
      }),
    ];

    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService]);

  const filteredEvents = itemEvents.filter((event): event is ItemEvent => !event.header);

  const renderChart = () => {
    switch (selectedChart) {
      case 'cashflow':
        return (
          <CashFlowChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
          />
        );
      case 'category':
        return (
          <CategoryBreakdownChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
          />
        );
      case 'account-balance':
        return (
          <AccountBalanceChart
            itemEvents={filteredEvents}
            accounts={accounts}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
          />
        );
      case 'upcoming-bills':
        return (
          <UpcomingBillsChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
          />
        );
      default:
        return null;
    }
  };

  if (!selectedBudget) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          <div className="charts-empty-state">
            <IonIcon icon={barChart} />
            <IonText>
              <h2>No Budget Selected</h2>
              <p>Please select a budget to view charts</p>
            </IonText>
          </div>
        </IonContent>
      </IonPage>
    );
  }

  if (filteredEvents.length === 0) {
    return (
      <IonPage>
        <AppHeader />
        <IonContent>
          <div className="charts-empty-state">
            <IonIcon icon={analytics} />
            <IonText>
              <h2>No Data Available</h2>
              <p>Add items to your budget to see charts</p>
            </IonText>
          </div>
        </IonContent>
      </IonPage>
    );
  }

  return (
    <IonPage>
      <AppHeader />
      <IonContent className="charts-content">
        <ChartToolbar
          selectedChart={selectedChart}
          onChartSelect={setSelectedChart}
          disabled={filteredEvents.length === 0}
        />
        <div className="chart-full-container">
          {renderChart()}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default ChartsPage;