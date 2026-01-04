import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { IonContent, IonText } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { useParams } from 'react-router-dom';
import { useNavigation } from '@/core/hooks/useNavigation';
import { barChartOutline, analyticsOutline } from 'ionicons/icons';
import { combineLatest } from 'rxjs';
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
import { getEffectiveForecastMonths } from '../../services/state';
import './ChartsPage.scss';

interface RouteParams {
  budgetId: string;
  chartName?: string;
}

const DEFAULT_CHART = 'account-balance';

const ChartsPage: React.FC = () => {
  const { budgetTrackerService, isMobile } = useApp();
  const { budgetId, chartName } = useParams<RouteParams>();
  const { setConfig } = useAppHeaderConfig();
  const { navigate, replace } = useNavigation();

  // URL is the source of truth for selected chart
  const selectedChart = chartName || DEFAULT_CHART;

  // Track if we've done URL normalization (entering via /reports without chartName)
  const hasNormalizedUrl = useRef(!!chartName);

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
  const [toolbarSettingsClick, setToolbarSettingsClick] = useState<(() => void) | null>(null);
  const [forecastYears, setForecastYears] = useState<number>(1);

  useFontSize(); // Triggers re-render when font size changes
  // Recalculate scaled fonts when fontSize changes - don't memoize to ensure updates
  const scaledFontSizes = getScaledChartFonts();

  // URL normalization: if entering via /reports without chartName, replace with default chart
  // This only runs once on mount - not a bidirectional sync
  useEffect(() => {
    if (!hasNormalizedUrl.current && budgetId) {
      hasNormalizedUrl.current = true;
      const normalizedRoute = ROUTES.BUDGET_TRACKER_REPORTS_CHART.replace(
        ':budgetId',
        budgetId,
      ).replace(':chartName', DEFAULT_CHART);
      replace(normalizedRoute);
    }
  }, [budgetId, replace]);

  // Handle chart selection - navigates directly from click, no useEffect sync
  const handleChartSelect = useCallback(
    (chartId: string) => {
      const route = ROUTES.BUDGET_TRACKER_REPORTS_CHART.replace(
        ':budgetId',
        budgetId,
      ).replace(':chartName', chartId);
      navigate(route);
    },
    [budgetId, navigate],
  );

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
    setPeriodOffset(0);
    StorageUtils.saveChartsPeriodType(newPeriod);
  }, []);

  useEffect(() => {
    // Use combineLatest to ensure all core data arrives together
    // This prevents chart calculations with mismatched data
    const coreDataSubscription = combineLatest([
      budgetTrackerService.items$,
      budgetTrackerService.accounts$,
      budgetTrackerService.categories$,
      budgetTrackerService.itemChanges$,
      budgetTrackerService.itemEvents$,
    ]).subscribe({
      next: ([itms, accts, cats, changes, events]) => {
        // Update all state atomically
        setItems(itms || []);
        setAccounts(accts || []);
        setCategories(cats || []);
        setItemChanges(changes || []);
        setItemEvents(events || []);
        // Mark as loaded only when all core data is present
        const hasData = (itms?.length ?? 0) > 0 &&
                       (accts?.length ?? 0) > 0 &&
                       (cats?.length ?? 0) > 0;
        setIsDataLoaded(hasData);
      },
      error: (error) => console.error('Error subscribing to chart data:', error),
    });

    // Budget subscription can remain separate as it doesn't affect chart calculations
    const budgetSubscription = budgetTrackerService.selectedBudget$.subscribe({
      next: (budget) => {
        setSelectedBudget(budget);
        if (budget?.cur) {
          setCurrency(budget.cur);
        }
      },
      error: (error) =>
        console.error('Error subscribing to selected budget:', error),
    });

    // Subscribe to forecast years for chart calculations
    const forecastYearsSubscription = budgetTrackerService.forecastYears$.subscribe({
      next: (years) => setForecastYears(years),
      error: (error) =>
        console.error('Error subscribing to forecast years:', error),
    });

    return () => {
      coreDataSubscription.unsubscribe();
      budgetSubscription.unsubscribe();
      forecastYearsSubscription.unsubscribe();
    };
  }, [budgetTrackerService]);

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

    const forecastMonths = getEffectiveForecastMonths(forecastYears);
    console.log('[ChartsPage] Recalculating events with headers for charts', {
      itemsCount: items.length,
      accountsCount: accounts.length,
      categoriesCount: categories.length,
      changesCount: itemChanges.length,
      forecastYears,
      forecastMonths,
    });

    return calculateItemEvents({
      items,
      accounts,
      categories,
      changes: itemChanges,
      settings: {
        plnHd: PlannerHeaderType.Week,
      },
      forecastMonths,
    });
  }, [items, accounts, categories, itemChanges, forecastYears]);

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
          <Icon ionIcon={analyticsOutline} />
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
            accounts={accounts}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            periodOffset={periodOffset}
            onPeriodOffsetChange={setPeriodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
            onToolbarSettingsClick={setToolbarSettingsClick}
            chartMode="bars"
          />
        );
      case 'cashflow-sankey':
        return (
          <D3CashFlowChart
            itemEvents={filteredEvents}
            categories={categories}
            accounts={accounts}
            currency={currency}
            budgetTrackerService={budgetTrackerService}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            periodOffset={periodOffset}
            onPeriodOffsetChange={setPeriodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
            onToolbarSettingsClick={setToolbarSettingsClick}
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
            onToolbarSettingsClick={setToolbarSettingsClick}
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
          <Icon ionIcon={barChartOutline} />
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
          <Icon ionIcon={analyticsOutline} />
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
            onChartSelect={handleChartSelect}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            dateRangeText={dateRangeText}
            onPreviousPeriod={handlePreviousPeriod}
            onNextPeriod={handleNextPeriod}
            canGoPrevious={canGoPrevious}
            canGoNext={canGoNext}
            disabled={filteredEvents.length === 0}
            onSettingsClick={toolbarSettingsClick ?? undefined}
            excludePeriods={['daily']}
            showForecastPeriod
          />
          <div className="chart-full-container">
            {!isMobile && (
              <h2
                style={{
                  margin: 0,
                  marginTop: '16px',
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
