import React, { useState, useEffect, useMemo, useCallback, ReactNode } from 'react';
import { IonContent, IonText, IonIcon } from '@ionic/react';
import { useParams, useHistory } from 'react-router-dom';
import { barChart, analytics } from 'ionicons/icons';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { ROUTES } from '@/core/features/app/Routes';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import {
  GridItemEvent,
  ItemEvent,
  ItemEventChange,
  Account,
  Category,
  Budget,
  Item,
  PlannerHeaderType,
} from '@my-eb-app/shared/types/budget-tracker';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { StorageUtils } from '@/core/utils/StorageUtils';
import D3CashFlowChart from '../components/charts/D3CashFlowChart';
import CategoryBreakdown3LevelChart from '../components/charts/CategoryBreakdown3LevelChart';
import D3AccountBalanceChart from '../components/charts/D3AccountBalanceChart';
import D3UpcomingBillsChart from '../components/charts/D3UpcomingBillsChart';
import ChartToolbar from '../components/ChartToolbar';
import { PeriodType } from '../components/charts/PeriodSelector';
import { chartTypes } from '../constants/chartTypes';
import { calculateItemEvents } from '@my-eb-app/shared';
import './ChartsPage.scss';

interface RouteParams {
  budgetId: string;
  chartName?: string;
}

const ChartsPage: React.FC = () => {
  const { budgetTrackerService, isMobile } = useApp();
  const { budgetId, chartName } = useParams<RouteParams>();
  const { setConfig } = useAppHeaderConfig();
  const history = useHistory();
  const [selectedChart, setSelectedChart] = useState<string>(
    chartName || 'account-balance',
  );
  const [selectedPeriod, setSelectedPeriod] = useState<PeriodType>('monthly');
  const [periodOffset, setPeriodOffset] = useState<number>(0);
  const [itemEvents, setItemEvents] = useState<GridItemEvent[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [itemChanges, setItemChanges] = useState<ItemEventChange[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);
  const [currency, setCurrency] = useState<string>('USD');
  const [dateRangeText, setDateRangeText] = useState<string>('');
  const [canGoPrevious, setCanGoPrevious] = useState<boolean>(false);
  const [canGoNext, setCanGoNext] = useState<boolean>(false);
  const [isDataLoaded, setIsDataLoaded] = useState<boolean>(false);
  const [toolbarSettingsButton, setToolbarSettingsButton] = useState<ReactNode>(null);

  const { fontSize } = useFontSize(); // Triggers re-render when font size changes
  // Recalculate scaled fonts when fontSize changes - don't memoize to ensure updates
  const scaledFontSizes = getScaledChartFonts();

  // Update URL when chart changes
  useEffect(() => {
    if (budgetId && selectedChart) {
      const newRoute = ROUTES.BUDGET_TRACKER_REPORTS_CHART.replace(
        ':budgetId',
        budgetId,
      ).replace(':chartName', selectedChart);
      history.replace(newRoute);
    }
  }, [selectedChart, budgetId, history]);

  // Update selected chart when URL changes (e.g., on refresh)
  useEffect(() => {
    if (chartName && chartName !== selectedChart) {
      setSelectedChart(chartName);
    }
  }, [chartName]);

  // Load saved chart period type on mount
  useEffect(() => {
    StorageUtils.getChartsPeriodType().then((savedPeriodType) => {
      if (savedPeriodType) {
        setSelectedPeriod(savedPeriodType as PeriodType);
      }
    });
  }, []);

  // Save chart period type when it changes
  const handlePeriodChange = useCallback((newPeriod: PeriodType) => {
    setSelectedPeriod(newPeriod);
    StorageUtils.saveChartsPeriodType(newPeriod);
  }, []);

  useEffect(() => {
    const subscriptions = [
      budgetTrackerService.itemEvents$.subscribe({
        next: (events) => {
          if (events) {
            setItemEvents(events);
          }
        },
        error: (error) =>
          console.error('Error subscribing to item events:', error),
      }),
      budgetTrackerService.items$.subscribe({
        next: (itms) => {
          if (itms) {
            setItems(itms);
          }
        },
        error: (error) => console.error('Error subscribing to items:', error),
      }),
      budgetTrackerService.itemChanges$.subscribe({
        next: (changes) => {
          if (changes) {
            setItemChanges(changes);
          }
        },
        error: (error) =>
          console.error('Error subscribing to item changes:', error),
      }),
      budgetTrackerService.accounts$.subscribe({
        next: (accts) => {
          if (accts) {
            setAccounts(accts);
          }
        },
        error: (error) =>
          console.error('Error subscribing to accounts:', error),
      }),
      budgetTrackerService.categories$.subscribe({
        next: (cats) => {
          if (cats) {
            setCategories(cats);
          }
        },
        error: (error) =>
          console.error('Error subscribing to categories:', error),
      }),
      budgetTrackerService.selectedBudget$.subscribe({
        next: (budget) => {
          setSelectedBudget(budget);
          if (budget?.cur) {
            setCurrency(budget.cur);
          }
        },
        error: (error) =>
          console.error('Error subscribing to selected budget:', error),
      }),
    ];

    return () => subscriptions.forEach((sub) => sub.unsubscribe());
  }, [budgetTrackerService]);

  // Mark data as loaded once we have accounts, categories, and items
  useEffect(() => {
    if (accounts.length > 0 && categories.length > 0 && items.length > 0) {
      setIsDataLoaded(true);
    }
  }, [accounts, categories, items]);

  // Calculate events with headers for account balance chart
  // This ensures the chart always has headers for proper balance calculations,
  // independent of the Planner's headerType preference
  const eventsWithHeaders = useMemo(() => {
    if (
      items.length === 0 ||
      accounts.length === 0 ||
      categories.length === 0
    ) {
      return [];
    }

    console.log('[ChartsPage] Recalculating events with headers for charts', {
      itemsCount: items.length,
      accountsCount: accounts.length,
      categoriesCount: categories.length,
      changesCount: itemChanges.length,
    });

    return calculateItemEvents({
      items,
      accounts,
      categories,
      changes: itemChanges,
      settings: {
        plnHd: PlannerHeaderType.Week,
      },
    });
  }, [items, accounts, categories, itemChanges]);

  // For account balance chart, use independently calculated events with headers
  // For other charts, use itemEvents$ from service and filter out headers
  const filteredEvents = useMemo(() => {
    if (selectedChart === 'account-balance') {
      // Use events with headers for account balance chart
      return eventsWithHeaders;
    }
    // Filter out headers for other charts
    return itemEvents.filter((event): event is ItemEvent => !event.header);
  }, [eventsWithHeaders, itemEvents, selectedChart]);

  const currentChartTitle = useMemo(() => {
    // Search in top-level charts
    const chart = chartTypes.find((c) => c.id === selectedChart);
    if (chart) return chart.name;

    // Search in children - return parent name only
    for (const parent of chartTypes) {
      if (parent.children) {
        const child = parent.children.find((c) => c.id === selectedChart);
        if (child) return parent.name;
      }
    }
    return '';
  }, [selectedChart]);

  // Reset period offset when period type changes
  useEffect(() => {
    setPeriodOffset(0);
  }, [selectedPeriod]);

  // Clear toolbar settings button when switching charts
  useEffect(() => {
    setToolbarSettingsButton(null);
  }, [selectedChart]);

  // Handle period navigation
  const handlePreviousPeriod = () => {
    setPeriodOffset(periodOffset - 1);
  };

  const handleNextPeriod = () => {
    // Use callback pattern to prevent race conditions with rapid clicks
    setPeriodOffset((currentOffset) => {
      // Add 5-year limit check for Account Balances chart
      if (selectedChart === 'account-balance') {
        const maxFutureOffset = {
          daily: 365 * 5,
          weekly: 52 * 5,
          monthly: 12 * 5,
          quarterly: 4 * 5,
          yearly: 5,
          payperiod: 26 * 5, // Approximately biweekly for 5 years
        };

        if (
          currentOffset >=
          maxFutureOffset[selectedPeriod as keyof typeof maxFutureOffset]
        ) {
          return currentOffset; // Don't allow navigation beyond 5 years
        }
      }

      return currentOffset + 1;
    });
  };

  // Memoize navigation state change handler to prevent infinite re-renders
  const handleNavigationStateChange = useCallback(
    (canPrev: boolean, canNext: boolean) => {
      setCanGoPrevious(canPrev);
      setCanGoNext(canNext);
    },
    [],
  );

  // Configure the shared AppHeader (no search on charts page)
  useEffect(() => {
    setConfig({});
  }, [setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  const renderChart = () => {
    // Wait for data to load before rendering charts
    if (!isDataLoaded) {
      return (
        <div className="charts-empty-state">
          <IonIcon icon={analytics} />
          <IonText>
            <h2>Loading Chart Data...</h2>
          </IonText>
        </div>
      );
    }

    switch (selectedChart) {
      case 'cashflow-bars':
        return (
          <D3CashFlowChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            periodOffset={periodOffset}
            onPeriodOffsetChange={setPeriodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
            onToolbarSettingsButtonChange={setToolbarSettingsButton}
            chartMode="bars"
          />
        );
      case 'cashflow-sankey':
        return (
          <D3CashFlowChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            periodOffset={periodOffset}
            onPeriodOffsetChange={setPeriodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
            onToolbarSettingsButtonChange={setToolbarSettingsButton}
            chartMode="sankey"
          />
        );
      case 'category':
        return (
          <CategoryBreakdown3LevelChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            periodOffset={periodOffset}
            onPeriodOffsetChange={setPeriodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
          />
        );
      case 'account-balance':
        return (
          <D3AccountBalanceChart
            itemEvents={filteredEvents}
            accounts={accounts}
            categories={categories}
            budgetTrackerService={budgetTrackerService}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            periodOffset={periodOffset}
            onPeriodOffsetChange={setPeriodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
          />
        );
      case 'unpaid-expenses':
        return (
          <D3UpcomingBillsChart
            itemEvents={filteredEvents}
            categories={categories}
            currency={currency}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            periodOffset={periodOffset}
            onPeriodOffsetChange={setPeriodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
          />
        );
      default:
        return null;
    }
  };

  if (!selectedBudget) {
    return (
      <IonContent>
        <div className="charts-empty-state">
          <IonIcon icon={barChart} />
          <IonText>
            <h2>No Budget Selected</h2>
            <p>Please select a budget to view charts</p>
          </IonText>
        </div>
      </IonContent>
    );
  }

  if (filteredEvents.length === 0) {
    return (
      <IonContent>
        <div className="charts-empty-state">
          <IonIcon icon={analytics} />
          <IonText>
            <h2>No Data Available</h2>
            <p>Add items to your budget to see charts</p>
          </IonText>
        </div>
      </IonContent>
    );
  }

  return (
    <IonContent className="charts-content">
        <div className="page-layout">
          <ChartToolbar
            selectedChart={selectedChart}
            onChartSelect={setSelectedChart}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            dateRangeText={dateRangeText}
            onPreviousPeriod={handlePreviousPeriod}
            onNextPeriod={handleNextPeriod}
            canGoPrevious={canGoPrevious}
            canGoNext={canGoNext}
            disabled={filteredEvents.length === 0}
            settingsButton={toolbarSettingsButton}
          />
          <div className="chart-full-container">
            {!isMobile && (
              <h2
                style={{
                  margin: 0,
                  marginBottom: '20px',
                  fontSize: `${scaledFontSizes.pageTitle}px`,
                  fontWeight: 600,
                  textAlign: 'left',
                  color: 'var(--ion-text-color)',
                }}
              >
                {currentChartTitle}
              </h2>
            )}
            {renderChart()}
          </div>
        </div>
      </IonContent>
  );
};

export default ChartsPage;
