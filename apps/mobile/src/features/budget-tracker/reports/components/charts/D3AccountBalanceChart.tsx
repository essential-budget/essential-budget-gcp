import React, {
  useMemo,
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
} from 'react';
import { select } from 'd3-selection';
import { scaleTime, scaleOrdinal } from 'd3-scale';
import { axisBottom, axisLeft } from 'd3-axis';
import { line, curveMonotoneX } from 'd3-shape';
import 'd3-transition';
import { IonList, IonItem, IonLabel, IonListHeader } from '@ionic/react';
import { EBToggle } from '@/core/components/EBToggle';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { StorageUtils } from '@/core/utils/StorageUtils';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import { PeriodType } from './PeriodSelector';
import { getDateRangeForPeriod, formatDateRange } from '../../utils/chartUtils';
import { getPeriodDisplayName } from '../../utils/periodUtils';
import { filterScheduledEvents } from '../../utils/chartDataMerger';
import {
  ItemEvent,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import { DateUtils, NumberUtils } from '@my-eb-app/shared';
import { IBudgetTrackerService } from '@/features/budget-tracker/services/IBudgetTrackerService';
import {
  ItemEventHeader,
  GridItemEvent,
} from '@my-eb-app/shared/types/budget-tracker';
import { useFontSize } from '@/core/hooks/useFontSize';
import { getScaledChartFonts } from '@/core/utils/FontScaleUtils';
import D3Tooltip, { TooltipPosition } from './d3/D3Tooltip';
import TreeLegend, { TreeLegendItem } from './d3/TreeLegend';
import { useTheme } from '@/core/contexts/ThemeContext';
import ChartLayout from './ChartLayout';
import { calculateDimensions, createLinearScale } from './d3/d3ChartUtils';
import { useChartZoom } from '../../hooks/useChartZoom';
import { ZoomControls } from './ZoomControls';
import AccountEditModal from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import ItemEventEditModal from '@/features/budget-tracker/planner/components/ItemEventEditModal';

interface AccountBalanceChartProps {
  itemEvents: GridItemEvent[]; // Changed to accept headers too
  accounts: Account[];
  categories: Category[];
  budgetTrackerService: IBudgetTrackerService;
  selectedPeriod?: PeriodType;
  onPeriodChange?: (period: PeriodType) => void;
  periodOffset?: number;
  onPeriodOffsetChange?: (offset: number) => void;
  onDateRangeChange?: (text: string) => void;
  onNavigationStateChange?: (canPrev: boolean, canNext: boolean) => void;
  onToolbarSettingsClick?: (handler: (() => void) | null) => void;
  /** Header content rendered at top of legend area (desktop only) */
  legendHeader?: React.ReactNode;
}

interface ChartDataPoint {
  date: Date;
  dateLabel: string;
  total: number;
  [accountName: string]: number | Date | string | undefined;
}

const D3AccountBalanceChart: React.FC<AccountBalanceChartProps> = ({
  itemEvents,
  accounts,
  categories,
  budgetTrackerService,
  selectedPeriod = 'weekly',
  periodOffset = 0,
  onDateRangeChange,
  onNavigationStateChange,
  onToolbarSettingsClick,
  legendHeader,
}) => {
  const { isMobile, currency } = useApp();
  const { palette } = useTheme();
  const svgRef = useRef<SVGSVGElement>(null);
  const yAxisSvgRef = useRef<SVGSVGElement>(null); // Fixed Y-axis SVG
  const dimensionsRef = useRef({ width: 0, height: 0 });
  const [dimensionsKey, setDimensionsKey] = useState(0);
  // Track last dimensions to detect changes and trigger D3 re-render
  const lastDimensionsRef = useRef({ width: 0, height: 0 });
  const [svgElement, setSvgElement] = useState<SVGSVGElement | null>(null);
  const hasAnimatedRef = useRef(false);
  // Fixed Y-axis width to prevent re-render/shift on load
  const yAxisWidth = 70;
  const [hoveredAccount] = useState<string | null>(null);
  const [hoveredLegendItem, setHoveredLegendItem] =
    useState<TreeLegendItem | null>(null);
  const [tooltipData, setTooltipData] = useState<{
    visible: boolean;
    position: TooltipPosition;
    data:
      | (ChartDataPoint & { transactions?: any[]; allTransactions?: any[] })
      | null;
    accountName: string | null;
  }>({
    visible: false,
    position: { x: 0, y: 0 },
    data: null,
    accountName: null,
  });

  // Visualization mode - fixed to 'lines' only
  type VisualizationMode = 'lines' | 'area' | 'stacked' | 'glow';
  const vizMode: VisualizationMode = 'lines';

  // Subscribe to forecast years from service
  const [forecastYears, setForecastYears] = useState(1); // Default to 1 year
  useEffect(() => {
    const subscription = budgetTrackerService.forecastYears$.subscribe(
      (years) => setForecastYears(years),
    );
    return () => subscription.unsubscribe();
  }, [budgetTrackerService]);

  // Settings state
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [hiddenAccountIds, setHiddenAccountIds] = useState<string[]>([]);
  const [isSettingsLoaded, setIsSettingsLoaded] = useState(false);

  // Editing state
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [editingItemEvent, setEditingItemEvent] = useState<ItemEvent | null>(null);

  const { fontSize } = useFontSize();
  const scaledFontSizes = useMemo(() => getScaledChartFonts(fontSize), [fontSize]);

  // Zoom functionality
  const {
    zoomLevel,
    resetZoom,
    zoomIn,
    zoomOut,
    canZoomIn,
    canZoomOut,
    isDefaultZoom,
    containerRef: zoomContainerRef,
  } = useChartZoom();
  const chartContainerRef = useRef<HTMLDivElement>(null);

  // Synchronously update dimensionsKey when dimensions actually change
  // Uses useLayoutEffect to run before paint, avoiding visual scrunch
  useLayoutEffect(() => {
    const current = dimensionsRef.current;
    const last = lastDimensionsRef.current;
    if (current.width !== last.width || current.height !== last.height) {
      lastDimensionsRef.current = { ...current };
      setDimensionsKey((prev) => prev + 1);
    }
  });

  // Load settings on mount
  useEffect(() => {
    const loadSettings = async () => {
      const saved = await StorageUtils.getAccountBalanceSettings();
      if (saved) {
        setHiddenAccountIds(saved.hiddenAccountIds || []);
      }
      setIsSettingsLoaded(true);
    };
    loadSettings();
  }, []);

  // Auto-save settings on change
  useEffect(() => {
    if (!isSettingsLoaded) return;
    StorageUtils.saveAccountBalanceSettings({
      hiddenAccountIds,
    });
  }, [hiddenAccountIds, isSettingsLoaded]);

  // Register settings click handler with toolbar
  // Note: We wrap in () => () => to avoid React's functional update pattern
  // which would call the inner function immediately as a state updater
  useEffect(() => {
    onToolbarSettingsClick?.(() => () => setIsSettingsOpen(true));

    return () => {
      onToolbarSettingsClick?.(() => null);
    };
  }, [onToolbarSettingsClick]);

  // Filter accounts based on hidden settings and sort alphabetically
  const visibleAccounts = useMemo(
    () => accounts
      .filter((account) => !hiddenAccountIds.includes(account.id))
      .sort((a, b) => (a.nm || '').localeCompare(b.nm || '')),
    [accounts, hiddenAccountIds],
  );

  // Callback ref to capture SVG element
  const svgCallbackRef = useCallback((node: SVGSVGElement | null) => {
    svgRef.current = node;
    setSvgElement(node);
  }, []);

  // Filter out header events and resolved events for date range calculation and chart processing
  // Resolved events shouldn't affect balance projections - this chart shows future balances
  const nonHeaderItemEvents = useMemo(
    () => filterScheduledEvents(itemEvents),
    [itemEvents],
  );

  const dateRangeText = useMemo(() => {
    const { startDate, endDate } = getDateRangeForPeriod(
      selectedPeriod,
      DateUtils.toDateAtNoon(new Date()),
      nonHeaderItemEvents,
      categories,
      periodOffset,
    );
    return formatDateRange(startDate, endDate);
  }, [selectedPeriod, nonHeaderItemEvents, categories, periodOffset]);

  useEffect(() => {
    if (onDateRangeChange) {
      onDateRangeChange(dateRangeText);
    }
  }, [dateRangeText, onDateRangeChange]);

  // Navigation state
  const canNavigatePrevious = useMemo(() => periodOffset > 0, [periodOffset]);

  const canNavigateNext = useMemo(() => {
    // Calculate max offset based on forecast end date (Dec 31 of current year + forecastYears)
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    const currentDay = now.getDate();
    const targetYear = currentYear + forecastYears;
    const endDate = new Date(targetYear, 11, 31);

    // Calculate precise number of periods from current period to end of forecast
    const getMaxOffset = (): number => {
      switch (selectedPeriod) {
        case 'yearly':
          return targetYear - currentYear;
        case 'quarterly': {
          const currentQuarter = Math.floor(currentMonth / 3);
          const targetQuarter = 3; // Q4 (index 3)
          return (
            (targetYear - currentYear) * 4 + (targetQuarter - currentQuarter)
          );
        }
        case 'monthly':
          return (targetYear - currentYear) * 12 + (11 - currentMonth);
        case 'weekly': {
          // Calculate exact number of weeks
          // Get the start of the current week (Sunday)
          const currentWeekStart = new Date(now);
          currentWeekStart.setDate(currentDay - now.getDay());
          currentWeekStart.setHours(0, 0, 0, 0);
          // Count weeks from current week to end date
          const msPerWeek = 7 * 24 * 60 * 60 * 1000;
          return Math.floor(
            (endDate.getTime() - currentWeekStart.getTime()) / msPerWeek,
          );
        }
        case 'daily': {
          // Calculate exact number of days
          const startOfToday = new Date(currentYear, currentMonth, currentDay);
          const diffTime = endDate.getTime() - startOfToday.getTime();
          return Math.floor(diffTime / (24 * 60 * 60 * 1000));
        }
        case 'payperiod': {
          // Calculate exact number of pay periods (14 days each)
          const startOfToday = new Date(currentYear, currentMonth, currentDay);
          const diffTime = endDate.getTime() - startOfToday.getTime();
          return Math.floor(diffTime / (14 * 24 * 60 * 60 * 1000));
        }
        default:
          return 12;
      }
    };

    // Allow navigation up to the forecast period
    return periodOffset < getMaxOffset();
  }, [selectedPeriod, periodOffset, forecastYears]);

  // Communicate navigation state to parent
  useEffect(() => {
    onNavigationStateChange?.(canNavigatePrevious, canNavigateNext);
  }, [canNavigatePrevious, canNavigateNext, onNavigationStateChange]);

  // Process data and track which accounts had transactions on which dates
  const {
    chartData,
    finalBalances,
    accountTransactionData,
    allEventsByAccount,
  } = useMemo(() => {
    // itemEvents already contain headers if they were generated with headers enabled
    // Extract headers which contain aggregated income/expense data
    const headers = itemEvents.filter(
      (event: GridItemEvent): event is ItemEventHeader =>
        'header' in event && (event as any).header === true,
    );

    // Process events to generate chart data points
    const chartData: ChartDataPoint[] = [];

    // If we have headers, use them to create aggregated data points
    if (headers.length > 0) {
      // Find the current period header based on the date range
      // IMPORTANT: Use nonHeaderItemEvents (not merged) to keep pay period boundaries consistent
      const { startDate, endDate } = getDateRangeForPeriod(
        selectedPeriod,
        DateUtils.toDateAtNoon(new Date()),
        nonHeaderItemEvents,
        categories,
        periodOffset,
      );

      // Initialize running balances from the first event in the period
      const runningBalances: { [key: string]: number } = {};

      // Find the first event in the period that has totals
      // nonHeaderItemEvents already excludes headers and resolved events
      const firstEventInPeriod = nonHeaderItemEvents
        .filter((e) => e.payOn >= startDate && e.payOn < endDate)
        .sort((a, b) => a.payOn.getTime() - b.payOn.getTime())
        .find((e) => e.totals && e.totals.length > 0);

      if (firstEventInPeriod && firstEventInPeriod.totals) {
        // Use the totals from the first event, but adjust for the transaction itself
        // The totals show the balance AFTER the transaction
        firstEventInPeriod.totals.forEach((total) => {
          let balanceBeforeTransaction = total.bal;

          // If this account had the transaction, reverse it to get the starting balance
          if (firstEventInPeriod.item?.account?.nm === total.nm) {
            const amount = firstEventInPeriod.amt || 0;
            if (firstEventInPeriod.item?.category?.typ === 'I') {
              balanceBeforeTransaction -= amount; // Remove income
            } else if (firstEventInPeriod.item?.category?.typ === 'E') {
              balanceBeforeTransaction += amount; // Add back expense
            }
          }

          runningBalances[total.nm] = balanceBeforeTransaction;
        });
      } else {
        // No events with totals in period, check the last event before the period
        // nonHeaderItemEvents already excludes headers and resolved events
        const lastEventBefore = nonHeaderItemEvents
          .filter((e) => e.payOn < startDate)
          .sort((a, b) => b.payOn.getTime() - a.payOn.getTime())
          .find((e) => e.totals && e.totals.length > 0);

        if (lastEventBefore && lastEventBefore.totals) {
          // Use the balance from the last event before the period
          lastEventBefore.totals.forEach((total) => {
            runningBalances[total.nm] = total.bal;
          });
        } else {
          // No totals found, start from 0
          accounts.forEach((account) => {
            runningBalances[account.nm] = 0;
          });
        }
      }

      // Save the starting balances before we modify them
      const startingBalances = { ...runningBalances };

      // Group events by date to create data points (only within period)
      const eventsByDate = new Map<string, ItemEvent[]>();
      const headersByDate = new Map<string, ItemEventHeader>();

      // Extract headers from itemEvents (need all headers, not filtered)
      itemEvents.forEach((event: GridItemEvent) => {
        if (
          'header' in event &&
          event.header &&
          event.payOn >= startDate &&
          event.payOn < endDate
        ) {
          const dateKey = DateUtils.toDateAtNoon(event.payOn).toISOString();
          headersByDate.set(dateKey, event as ItemEventHeader);
        }
      });

      // Group non-header events by date (nonHeaderItemEvents excludes resolved)
      nonHeaderItemEvents.forEach((itemEvent) => {
        if (
          itemEvent.payOn >= startDate &&
          itemEvent.payOn < endDate &&
          itemEvent.item &&
          itemEvent.item.account
        ) {
          const dateKey = DateUtils.toDateAtNoon(itemEvent.payOn).toISOString();
          if (!eventsByDate.has(dateKey)) {
            eventsByDate.set(dateKey, []);
          }
          eventsByDate.get(dateKey)!.push(itemEvent);
        }
      });

      // Get all unique dates and sort them
      const allDates = new Set<string>([
        ...eventsByDate.keys(),
        ...headersByDate.keys(),
      ]);
      const sortedDates = Array.from(allDates).sort();

      // Process each date chronologically
      sortedDates.forEach((dateKey) => {
        const date = new Date(dateKey);
        const events = eventsByDate.get(dateKey) || [];

        // Process events for this date to update balances
        // Use the totals from the events if available (this is what PlannerGrid uses)
        const lastEventWithTotals = events
          .filter((e) => e.totals && e.totals.length > 0)
          .pop();

        if (lastEventWithTotals && lastEventWithTotals.totals) {
          // Use the actual balances from the event totals
          lastEventWithTotals.totals.forEach((total) => {
            runningBalances[total.nm] = total.bal;
          });
        } else {
          // Fallback: manually calculate if no totals available
          events.forEach((itemEvent) => {
            if (itemEvent.item && itemEvent.item.account) {
              const accountName = itemEvent.item.account.nm;
              const amount = itemEvent.amt || 0;

              if (itemEvent.item.category.typ === 'I') {
                runningBalances[accountName] =
                  (runningBalances[accountName] || 0) + amount;
              } else if (itemEvent.item.category.typ === 'E') {
                runningBalances[accountName] =
                  (runningBalances[accountName] || 0) - amount;
              }
            }
          });
        }

        // Create a data point for this date with current balances
        const total = Object.values(runningBalances).reduce(
          (sum, bal) => sum + bal,
          0,
        );

        const dataPoint: ChartDataPoint = {
          date,
          dateLabel: date.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          total,
          ...runningBalances,
        };

        chartData.push(dataPoint);
      });

      // Ensure we have data points at start and end of period
      if (chartData.length === 0 || chartData[0].date > startDate) {
        // Add a data point at the start of the period using the STARTING balances
        const startTotal = Object.values(startingBalances).reduce(
          (sum, bal) => sum + bal,
          0,
        );
        chartData.unshift({
          date: startDate,
          dateLabel: startDate.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          total: startTotal,
          ...startingBalances,
        });
      }

      // Filter data points to only show the selected period
      const periodData = chartData.filter(
        (d) => d.date >= startDate && d.date < endDate,
      );

      // Always include start and end dates as data points
      // Check if we already have data points for these dates
      const hasStartDate = periodData.some(
        (d) =>
          d.date.toISOString().split('T')[0] ===
          startDate.toISOString().split('T')[0],
      );
      const hasEndDate = periodData.some((d) => {
        // End date is exclusive, so we check for the day before
        const dayBeforeEnd = new Date(endDate);
        dayBeforeEnd.setDate(dayBeforeEnd.getDate() - 1);
        return (
          d.date.toISOString().split('T')[0] ===
          dayBeforeEnd.toISOString().split('T')[0]
        );
      });

      // If we don't have a data point for the start date, create one
      if (!hasStartDate && periodData.length > 0) {
        // Use the running balances at the start of the period
        const firstPoint = periodData[0];
        periodData.unshift({
          date: startDate,
          dateLabel: startDate.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          total: firstPoint.total,
          ...Object.fromEntries(
            accounts.map((acc) => [acc.nm, firstPoint[acc.nm] || 0]),
          ),
        });
      }

      // If we don't have a data point for the last day, create one
      if (!hasEndDate && periodData.length > 0) {
        const lastPoint = periodData[periodData.length - 1];
        const dayBeforeEnd = new Date(endDate);
        dayBeforeEnd.setDate(dayBeforeEnd.getDate() - 1);

        periodData.push({
          date: dayBeforeEnd,
          dateLabel: dayBeforeEnd.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          total: lastPoint.total,
          ...Object.fromEntries(
            accounts.map((acc) => [acc.nm, lastPoint[acc.nm] || 0]),
          ),
        });
      }

      const finalBalances =
        periodData.length > 0 ? periodData[periodData.length - 1] : null;

      // Track individual transaction events for each account
      interface TransactionEvent {
        id: string;
        date: Date;
        amount: number;
        name: string;
        type: 'I' | 'E'; // Income or Expense
      }

      // Build a map of account name -> array of transaction events
      const transactionEventsMap = new Map<string, TransactionEvent[]>();
      const eventsByAccountMap = new Map<string, ItemEvent[]>();

      // Track all events for each account (nonHeaderItemEvents excludes resolved)
      nonHeaderItemEvents.forEach((itemEvent) => {
        // Track both income (I) and expense (E) events within the period
        if (
          itemEvent.item &&
          (itemEvent.item.category?.typ === 'I' ||
            itemEvent.item.category?.typ === 'E') &&
          itemEvent.payOn >= startDate &&
          itemEvent.payOn < endDate
        ) {
          const accountName = itemEvent.item.account.nm;

          if (!transactionEventsMap.has(accountName)) {
            transactionEventsMap.set(accountName, []);
          }
          if (!eventsByAccountMap.has(accountName)) {
            eventsByAccountMap.set(accountName, []);
          }

          // Add the individual event
          transactionEventsMap.get(accountName)!.push({
            id: itemEvent.id,
            date: DateUtils.toDateAtNoon(itemEvent.payOn),
            amount: itemEvent.amt || 0,
            name: itemEvent.item.nm,
            type: itemEvent.item.category.typ as 'I' | 'E',
          });

          eventsByAccountMap.get(accountName)!.push(itemEvent);
        }
      });

      // Return the period data
      return {
        chartData: periodData,
        finalBalances,
        accountTransactionData: transactionEventsMap,
        allEventsByAccount: eventsByAccountMap,
      };
    } else {
      // No headers - process events directly to create daily balance snapshots
      // IMPORTANT: Use nonHeaderItemEvents (not merged) to keep pay period boundaries consistent
      const { startDate, endDate } = getDateRangeForPeriod(
        selectedPeriod,
        DateUtils.toDateAtNoon(new Date()),
        nonHeaderItemEvents,
        categories,
        periodOffset,
      );

      // Group events by date (nonHeaderItemEvents excludes resolved)
      const eventsByDate = new Map<string, ItemEvent[]>();
      nonHeaderItemEvents.forEach((itemEvent) => {
        const dateKey = DateUtils.toDateAtNoon(itemEvent.payOn).toISOString();
        if (!eventsByDate.has(dateKey)) {
          eventsByDate.set(dateKey, []);
        }
        eventsByDate.get(dateKey)!.push(itemEvent);
      });

      // Calculate running balances for each date
      const runningBalances: { [key: string]: number } = {};
      accounts.forEach((account) => {
        runningBalances[account.nm] = account.bal || 0;
      });

      // Sort dates and create data points
      const sortedDates = Array.from(eventsByDate.keys()).sort();

      sortedDates.forEach((dateKey) => {
        const date = new Date(dateKey);
        const dayEvents = eventsByDate.get(dateKey)!;

        // Process events for this date
        dayEvents.forEach((itemEvent) => {
          if (itemEvent.item && itemEvent.item.account) {
            const accountName = itemEvent.item.account.nm;
            const amount = itemEvent.amt || 0;

            if (itemEvent.item.category.typ === 'I') {
              runningBalances[accountName] =
                (runningBalances[accountName] || 0) + amount;
            } else if (itemEvent.item.category.typ === 'E') {
              runningBalances[accountName] =
                (runningBalances[accountName] || 0) - amount;
            }
          }
        });

        // Calculate total
        const total = Object.values(runningBalances).reduce(
          (sum, bal) => sum + bal,
          0,
        );

        // Create data point
        chartData.push({
          date,
          dateLabel: date.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          total,
          ...runningBalances,
        });
      });

      // Filter to only include the selected period
      const periodData = chartData.filter(
        (d) => d.date >= startDate && d.date < endDate,
      );

      // Ensure we have data points for start and end dates
      const hasStartDate = periodData.some(
        (d) =>
          d.date.toISOString().split('T')[0] ===
          startDate.toISOString().split('T')[0],
      );
      const hasEndDate = periodData.some((d) => {
        const dayBeforeEnd = new Date(endDate);
        dayBeforeEnd.setDate(dayBeforeEnd.getDate() - 1);
        return (
          d.date.toISOString().split('T')[0] ===
          dayBeforeEnd.toISOString().split('T')[0]
        );
      });

      // Add start date if missing
      if (!hasStartDate) {
        // Start with initial account balances
        const startBalances: { [key: string]: number } = {};
        accounts.forEach((account) => {
          startBalances[account.nm] = account.bal || 0;
        });
        const startTotal = Object.values(startBalances).reduce(
          (sum, bal) => sum + bal,
          0,
        );

        periodData.unshift({
          date: startDate,
          dateLabel: startDate.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          total: startTotal,
          ...startBalances,
        });
      }

      // Add end date if missing
      if (!hasEndDate && periodData.length > 0) {
        const lastPoint = periodData[periodData.length - 1];
        const dayBeforeEnd = new Date(endDate);
        dayBeforeEnd.setDate(dayBeforeEnd.getDate() - 1);

        periodData.push({
          date: dayBeforeEnd,
          dateLabel: dayBeforeEnd.toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          total: lastPoint.total,
          ...Object.fromEntries(
            accounts.map((acc) => [acc.nm, lastPoint[acc.nm] || 0]),
          ),
        });
      }

      const finalBalances =
        periodData.length > 0 ? periodData[periodData.length - 1] : null;

      // Track individual transaction events for each account
      interface TransactionEvent {
        id: string;
        date: Date;
        amount: number;
        name: string;
        type: 'I' | 'E'; // Income or Expense
      }

      // Build a map of account name -> array of transaction events
      const transactionEventsMap = new Map<string, TransactionEvent[]>();
      const eventsByAccountMap = new Map<string, ItemEvent[]>();

      // Track all events for each account (nonHeaderItemEvents excludes resolved)
      nonHeaderItemEvents.forEach((itemEvent) => {
        // Track both income (I) and expense (E) events within the period
        if (
          itemEvent.item &&
          (itemEvent.item.category?.typ === 'I' ||
            itemEvent.item.category?.typ === 'E') &&
          itemEvent.payOn >= startDate &&
          itemEvent.payOn < endDate
        ) {
          const accountName = itemEvent.item.account.nm;

          if (!transactionEventsMap.has(accountName)) {
            transactionEventsMap.set(accountName, []);
          }
          if (!eventsByAccountMap.has(accountName)) {
            eventsByAccountMap.set(accountName, []);
          }

          // Add the individual event
          transactionEventsMap.get(accountName)!.push({
            id: itemEvent.id,
            date: DateUtils.toDateAtNoon(itemEvent.payOn),
            amount: itemEvent.amt || 0,
            name: itemEvent.item.nm,
            type: itemEvent.item.category.typ as 'I' | 'E',
          });

          eventsByAccountMap.get(accountName)!.push(itemEvent);
        }
      });

      return {
        chartData: periodData,
        finalBalances,
        accountTransactionData: transactionEventsMap,
        allEventsByAccount: eventsByAccountMap,
      };
    }
  }, [itemEvents, accounts, categories, selectedPeriod, periodOffset, nonHeaderItemEvents]);

  // Account colors - use theme palette or fallback to defaults
  const accountColors = useMemo(() => {
    const defaultColors = [
      '#43ecb4', // bright mint/teal
      '#f59e0b', // amber/gold
      '#ef4444', // bright red
      '#a855f7', // vivid purple
      '#06b6d4', // cyan
      '#84cc16', // lime green
      '#ec4899', // hot pink
      '#f97316', // orange
      '#10b981', // emerald
      '#8b5cf6', // violet
      '#0ea5e9', // sky blue
      '#eab308', // yellow
      '#14b8a6', // teal
      '#f43f5e', // rose
      '#22d3ee', // light cyan
      '#a3e635', // bright green
      '#fb923c', // light orange
      '#c084fc', // light purple
      '#2dd4bf', // aquamarine
      '#fbbf24', // golden yellow
    ];
    const colors = palette.pal.length > 0 ? palette.pal : defaultColors;
    return scaleOrdinal(colors);
  }, [palette.pal]);

  // Calculate total for visible accounts only
  const visibleTotal = useMemo(() => {
    if (!finalBalances) return 0;
    return visibleAccounts.reduce((sum, account) => {
      const balance = (finalBalances[account.nm] as number) || 0;
      return sum + balance;
    }, 0);
  }, [finalBalances, visibleAccounts]);

  // Calculate starting total for visible accounts (final balance - net change from events)
  const visibleStartingTotal = useMemo(() => {
    if (!finalBalances) return 0;
    return visibleAccounts.slice(0, 5).reduce((sum, account) => {
      const finalBalance = (finalBalances[account.nm] as number) || 0;
      const accountEvents = allEventsByAccount?.get(account.nm) || [];

      let netChange = 0;
      accountEvents.forEach((itemEvent) => {
        const amount = itemEvent.amt || 0;
        if (itemEvent.item?.category?.typ === 'I') {
          netChange += amount;
        } else if (itemEvent.item?.category?.typ === 'E') {
          netChange -= amount;
        }
      });

      return sum + (finalBalance - netChange);
    }, 0);
  }, [finalBalances, visibleAccounts, allEventsByAccount]);

  // Total line color - use last palette color to be distinct from account colors
  const totalLineColor = useMemo(() => {
    return palette.pal.length > 0
      ? palette.pal[palette.pal.length - 1]
      : '#3b82f6';
  }, [palette.pal]);

  // Convert to legend items - show account balances with breakdown (visible accounts only)
  const legendItems = useMemo<TreeLegendItem[]>(() => {
    if (!finalBalances || !chartData.length) return [];

    const items: TreeLegendItem[] = [];

    // First pass: calculate starting balances for all visible accounts
    // Starting balance = final balance - net change from events in period
    const accountStartingBalances = new Map<string, number>();

    visibleAccounts.slice(0, 5).forEach((account) => {
      const finalBalance = (finalBalances[account.nm] as number) || 0;
      const accountEvents = allEventsByAccount?.get(account.nm) || [];

      let netChange = 0;
      accountEvents.forEach((itemEvent) => {
        const amount = itemEvent.amt || 0;
        if (itemEvent.item?.category?.typ === 'I') {
          netChange += amount;
        } else if (itemEvent.item?.category?.typ === 'E') {
          netChange -= amount;
        }
      });

      const startingBalance = finalBalance - netChange;
      accountStartingBalances.set(account.id, startingBalance);
    });

    // Process events to get starting balance and changes for each visible account
    visibleAccounts.slice(0, 5).forEach((account, index) => {
      const finalBalance = (finalBalances[account.nm] as number) || 0;
      const color = accountColors(index.toString());

      // Get the events for this account from our tracked data
      const accountEvents = allEventsByAccount?.get(account.nm) || [];

      // Build children array (without starting balance - that goes on the account line)
      const children: TreeLegendItem[] = [];

      const calculatedStartingBalance = accountStartingBalances.get(account.id) || 0;

      // Add all individual events as children
      accountEvents.forEach((itemEvent) => {
        const amount = itemEvent.amt || 0;
        const displayAmount =
          itemEvent.item?.category?.typ === 'E' ? -amount : amount;

        // Format date as short date (e.g., "Jan 15")
        const shortDate = itemEvent.payOn.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
        });
        const eventName = `${itemEvent.item?.nm || 'Unknown'}: ${shortDate}`;

        children.push({
          id: `${account.id}-event-${itemEvent.id}`,
          name: eventName,
          value: displayAmount,
          color: color,
          // Store the event data for hover interaction and editing
          metadata: {
            eventId: itemEvent.id,
            date: itemEvent.payOn,
            accountName: account.nm,
            entity: itemEvent,
          },
        } as TreeLegendItem);
      });

      // Sort children alphabetically by name
      children.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

      // Only add the account with children if there are any events
      if (children.length > 0) {
        items.push({
          id: account.id,
          name: account.nm,
          value: finalBalance,
          color,
          children: children,
          metadata: {
            startingValue: calculatedStartingBalance,
          },
        });
      } else {
        // Just show the account without children if no activity
        // Still show starting → ending if they differ
        items.push({
          id: account.id,
          name: account.nm,
          value: finalBalance,
          color,
          metadata: calculatedStartingBalance !== finalBalance
            ? { startingValue: calculatedStartingBalance }
            : undefined,
        });
      }
    });

    return items;
  }, [
    finalBalances,
    visibleAccounts,
    visibleTotal,
    accountColors,
    allEventsByAccount,
    chartData,
    totalLineColor,
  ]);

  // Handle legend item double-click for editing
  const handleLegendDoubleClick = useCallback(
    (item: TreeLegendItem) => {
      // Check if this is an event node
      if (item.id.includes('-event-') && item.metadata?.entity) {
        const event = item.metadata.entity as ItemEvent;
        // Validate event has required data for editing
        if (event.schId) {
          budgetTrackerService.selectItemEvent(event);
          setEditingItemEvent(event);
        }
        return;
      }

      // Check if this is an account node (id is the account.id directly)
      const account = accounts.find((a) => a.id === item.id);
      if (account) {
        setEditingAccount(account);
      }
    },
    [accounts, budgetTrackerService],
  );

  // Render chart
  useEffect(() => {
    // TEMPORARILY DISABLED - investigating layout shift issues
    // Force disable all animations to prevent visual movement on render
    hasAnimatedRef.current = true;

    const dimensions = dimensionsRef.current;
    if (
      !svgElement ||
      dimensions.width <= 0 ||
      dimensions.height <= 0
    ) {
      return;
    }

    const svg = select(svgElement);

    // Clear previous content first (before data check to remove stale lines)
    svg.selectAll('*').remove();
    if (yAxisSvgRef.current) {
      select(yAxisSvgRef.current).selectAll('*').remove();
    }

    // If no data, return after clearing
    if (!chartData.length) {
      return;
    }

    const isMobileView = dimensions.width < 768;

    // Available width for chart content (excluding fixed Y-axis)
    const availableWidth = dimensions.width - yAxisWidth;

    // Margins for scrollable chart (no left margin - Y-axis is separate)
    const margins = {
      top: 20,
      right: isMobileView ? 10 : 20,
      bottom: 60,
      left: 0,
    };

    const dims = calculateDimensions(
      availableWidth,
      dimensions.height,
      margins,
    );

    // Ensure we have valid dimensions after margins
    if (dims.innerWidth <= 0 || dims.innerHeight <= 0) {
      return;
    }

    // Create scales
    const xScale = scaleTime()
      .domain([chartData[0].date, chartData[chartData.length - 1].date])
      .range([0, dims.innerWidth]);

    const allValues = chartData.flatMap((d) => {
      // Calculate visible total for this data point
      const visibleTotalForPoint = visibleAccounts.reduce((sum, account) => {
        const val = d[account.nm] as number;
        return sum + (typeof val === 'number' ? val : 0);
      }, 0);
      const values: number[] = [visibleTotalForPoint];
      visibleAccounts.forEach((account) => {
        const val = d[account.nm] as number;
        if (typeof val === 'number') values.push(val);
      });
      return values;
    });

    const yScale = createLinearScale(
      [Math.min(0, ...allValues), Math.max(...allValues)],
      [dims.innerHeight, 0],
    );

    // Create chart group
    const g = svg
      .append('g')
      .attr('transform', `translate(${dims.marginLeft},${dims.marginTop})`);

    // Add grid lines
    g.append('g')
      .attr('class', 'grid')
      .selectAll('line')
      .data(yScale.ticks())
      .join('line')
      .attr('x1', 0)
      .attr('x2', dims.innerWidth)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', 'var(--ion-color-light)')
      .attr('stroke-dasharray', '3,3')
      .attr('stroke-width', 1);

    // Add zero line if needed
    if (yScale.domain()[0] < 0) {
      g.append('line')
        .attr('x1', 0)
        .attr('x2', dims.innerWidth)
        .attr('y1', yScale(0))
        .attr('y2', yScale(0))
        .attr('stroke', 'var(--ion-color-medium)')
        .attr('stroke-width', 1.5)
        .attr('stroke-dasharray', '5,5');
    }

    // Create line generator
    const lineGenerator = line<ChartDataPoint>()
      .curve(curveMonotoneX)
      .x((d) => xScale(d.date));

    // Draw areas - removed (using lines mode only)

    // Draw account lines (visible accounts only)
    visibleAccounts.slice(0, 5).forEach((account, index) => {
      const accountLine = lineGenerator.y((d) =>
        yScale((d[account.nm] as number) || 0),
      );
      const color = accountColors(index.toString());

      // Draw line
      const path = g
        .append('path')
        .datum(chartData)
        .attr('class', `line-${account.id}`)
        .attr('fill', 'none')
        .attr('stroke', color)
        .attr('stroke-width', 2)
        .attr('d', accountLine)
        .style('cursor', 'pointer')
        .style('opacity', 0.9);

      // Apply drop shadow for better contrast
      path.style('filter', 'drop-shadow(0px 2px 3px rgba(0, 0, 0, 0.4))');

      // Animate line drawing only on first load
      if (!hasAnimatedRef.current) {
        const totalLength = (path.node() as SVGPathElement).getTotalLength();
        path
          .attr('stroke-dasharray', `${totalLength} ${totalLength}`)
          .attr('stroke-dashoffset', totalLength)
          .transition()
          .duration(800)
          .delay(index * 100)
          .attr('stroke-dashoffset', 0)
          .on('end', () => {
            // Remove dasharray after animation completes
            path.attr('stroke-dasharray', 'none');
          });
      }

      // Get the transaction events for this account
      const accountTransactionEvents =
        accountTransactionData.get(account.nm) || [];

      // Group transactions by date to consolidate multiple transactions
      const transactionsByDate = new Map<
        string,
        typeof accountTransactionEvents
      >();
      accountTransactionEvents.forEach((transaction) => {
        const dateKey = transaction.date.toISOString().split('T')[0]; // Use date only, not time
        if (!transactionsByDate.has(dateKey)) {
          transactionsByDate.set(dateKey, []);
        }
        transactionsByDate.get(dateKey)!.push(transaction);
      });

      // Create one point per date (with all transactions for that date)
      const transactionPoints = Array.from(transactionsByDate.entries()).map(
        ([, transactions]) => {
          // Use the first transaction's date for positioning
          const date = transactions[0].date;
          const transactionTime = date.getTime();

          // Check if we have an exact match in chartData (same day)
          const exactMatch = chartData.find((d) => {
            const chartDateTime = d.date.getTime();
            const timeDiff = Math.abs(chartDateTime - transactionTime);
            // Consider it a match if within 12 hours (to account for timezone/noon normalization)
            return timeDiff < 1000 * 60 * 60 * 12;
          });

          if (exactMatch) {
            // Use the exact balance from chart data
            const balance = (exactMatch[account.nm] as number) || 0;

            return {
              date: date,
              yPosition: yScale(balance),
              balance: balance,
              transactions: transactions, // All transactions for this date
              count: transactions.length,
            };
          }

          // Otherwise, interpolate between surrounding points
          let beforePoint: ChartDataPoint | null = null;
          let afterPoint: ChartDataPoint | null = null;

          for (let i = 0; i < chartData.length; i++) {
            const pointTime = chartData[i].date.getTime();
            if (pointTime <= transactionTime) {
              beforePoint = chartData[i];
            }
            if (pointTime > transactionTime && !afterPoint) {
              afterPoint = chartData[i];
              break;
            }
          }

          // Interpolate the balance
          let balance: number;
          let yPosition: number;

          if (beforePoint && afterPoint) {
            // Linear interpolation between two points
            const beforeTime = beforePoint.date.getTime();
            const afterTime = afterPoint.date.getTime();
            const ratio =
              (transactionTime - beforeTime) / (afterTime - beforeTime);

            const beforeBalance = (beforePoint[account.nm] as number) || 0;
            const afterBalance = (afterPoint[account.nm] as number) || 0;
            balance = beforeBalance + (afterBalance - beforeBalance) * ratio;
            yPosition = yScale(balance);
          } else if (beforePoint) {
            // Only have a before point (transaction is after all chart data)
            balance = (beforePoint[account.nm] as number) || 0;
            yPosition = yScale(balance);
          } else if (afterPoint) {
            // Only have an after point (transaction is before all chart data)
            balance = (afterPoint[account.nm] as number) || 0;
            yPosition = yScale(balance);
          } else {
            // No data points (shouldn't happen)
            balance = 0;
            yPosition = yScale(0);
          }

          return {
            date: date,
            yPosition: yPosition,
            balance: balance,
            transactions: transactions,
            count: transactions.length,
          };
        },
      );

      // Add vertical tick marks and dots for transaction events
      // Hide for quarterly and yearly periods (too many to display neatly)
      if (selectedPeriod !== 'quarterly' && selectedPeriod !== 'yearly') {
        // Add vertical tick marks for transaction events
        g.selectAll(`.tick-${account.id}`)
          .data(transactionPoints)
          .join('line')
          .attr('class', `tick-${account.id}`)
          .attr('x1', (d) => xScale(d.date))
          .attr('x2', (d) => xScale(d.date))
          .attr('y1', (d) => d.yPosition - 8)
          .attr('y2', (d) => d.yPosition + 8)
          .attr('stroke', color)
          .attr('stroke-width', 2)
          .style('opacity', 0.7);

        // Show transaction event dots on top of ticks
        const dotGroups = g
          .selectAll(`.dot-group-${account.id}`)
          .data(transactionPoints)
          .join('g')
          .attr('class', `dot-group-${account.id}`)
          .attr(
            'transform',
            (d) => `translate(${xScale(d.date)}, ${d.yPosition})`,
          )
          .style('cursor', 'pointer');

        // Add the main dot
        dotGroups.append('circle').attr('r', 3).attr('fill', color);

        // Add count badge if more than one transaction
        dotGroups
          .filter((d) => d.count > 1)
          .append('g')
          .attr('transform', 'translate(6, -6)')
          .each(function (d) {
            const badge = select(this);

            // Background circle for count
            badge
              .append('circle')
              .attr('r', 8)
              .attr('fill', color)
              .attr('stroke', 'var(--ion-background-color)')
              .attr('stroke-width', 1.5);

            // Count text
            badge
              .append('text')
              .attr('text-anchor', 'middle')
              .attr('dy', '0.35em')
              .attr('fill', 'var(--ion-background-color)')
              .style('font-size', '10px')
              .style('font-weight', 'bold')
              .text(d.count);
          });

        // Add hover interaction
        dotGroups
          .on('mouseenter', (event, d) => {
            // Show tooltip for this specific transaction
            const container = svgElement.parentElement?.getBoundingClientRect();
            if (container) {
              // Create a synthetic data point for the tooltip with transaction details
              const baseTooltipData: ChartDataPoint = {
                date: d.date,
                dateLabel: d.date.toLocaleDateString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                }),
                total: 0, // We'll calculate if needed
                [account.nm]: d.balance,
              };
              const tooltipDataPoint = {
                ...baseTooltipData,
                transactions: d.transactions, // Pass the transactions for the tooltip
              };

              setTooltipData({
                visible: true,
                position: {
                  x: event.clientX - container.left,
                  y: event.clientY - container.top,
                },
                data: tooltipDataPoint as ChartDataPoint & {
                  transactions?: any[];
                },
                accountName: account.nm,
              });
            }
          })
          .on('mouseleave', () => {
            setTooltipData({
              visible: false,
              position: { x: 0, y: 0 },
              data: null,
              accountName: null,
            });
          });
      }
    });

    // Draw total balance line for visible accounts only (prominent)
    const totalLine = lineGenerator.y((d) => {
      // Calculate visible total for this data point
      const visibleTotalForPoint = visibleAccounts.reduce((sum, account) => {
        const val = d[account.nm] as number;
        return sum + (typeof val === 'number' ? val : 0);
      }, 0);
      return yScale(visibleTotalForPoint);
    });
    const totalPath = g
      .append('path')
      .datum(chartData)
      .attr('class', 'line-total')
      .attr('fill', 'none')
      .attr('stroke', totalLineColor)
      .attr('stroke-width', 3)
      .attr('d', totalLine)
      .style('cursor', 'pointer');

    // Apply drop shadow for better contrast
    totalPath.style('filter', 'drop-shadow(0px 2px 3px rgba(0, 0, 0, 0.4))');

    // Animate total line only on first load
    if (!hasAnimatedRef.current) {
      const totalLength = (totalPath.node() as SVGPathElement).getTotalLength();
      totalPath
        .attr('stroke-dasharray', `${totalLength} ${totalLength}`)
        .attr('stroke-dashoffset', totalLength)
        .transition()
        .duration(1000)
        .attr('stroke-dashoffset', 0)
        .on('end', () => {
          // Remove dasharray after animation completes
          totalPath.attr('stroke-dasharray', 'none');
        });
    }

    // Mark as animated after first render
    hasAnimatedRef.current = true;

    // Collect all unique transaction dates for x-axis ticks (visible accounts only)
    const allTransactionDates = new Set<number>();
    visibleAccounts.slice(0, 5).forEach((account) => {
      const accountTransactions = accountTransactionData.get(account.nm) || [];
      accountTransactions.forEach((t) => {
        allTransactionDates.add(t.date.getTime());
      });
    });

    // Convert to Date array and sort
    let tickDates = Array.from(allTransactionDates)
      .map((time) => new Date(time))
      .sort((a, b) => a.getTime() - b.getTime());

    // Limit the number of ticks to avoid crowding
    const maxTicks = isMobile ? 4 : 6;
    if (tickDates.length > maxTicks) {
      // Sample evenly from the transaction dates
      const step = Math.ceil(tickDates.length / maxTicks);
      tickDates = tickDates.filter((_, index) => index % step === 0);
    }

    // If we have transaction dates, use them for ticks, otherwise use default
    const xAxis =
      tickDates.length > 0
        ? axisBottom(xScale)
            .tickValues(tickDates)
            .tickFormat((d) => {
              const date = d as Date;
              return `${date.getMonth() + 1}/${date.getDate()}`;
            })
        : axisBottom(xScale)
            .ticks(isMobile ? 4 : 6)
            .tickFormat((d) => {
              const date = d as Date;
              return `${date.getMonth() + 1}/${date.getDate()}`;
            });

    g.append('g')
      .attr('class', 'x-axis')
      .attr('transform', `translate(0,${dims.innerHeight})`)
      .call(xAxis)
      .call((g) =>
        g
          .selectAll('text')
          .style('font-size', `${scaledFontSizes.xAxisTick}px`)
          .attr('fill', 'currentColor')
          .style('color', 'var(--ion-text-color)')
          .style('text-anchor', 'end')
          .attr('dx', '-.8em')
          .attr('dy', '.15em')
          .attr('transform', 'rotate(-45)'),
      )
      .call((g) => g.select('.domain').remove())
      .call((g) =>
        g.selectAll('.tick line').attr('stroke', 'var(--ion-color-medium)'),
      );

    // Render Y-axis in fixed SVG
    // Y-axis values are in minor units (cents) from account balances
    // Convert to major units and use compact notation for large values
    const decimals = NumberUtils.getDecimalPlaces(currency);
    const formatYAxisValue = (d: number) => {
      const minorUnits = d as number;
      const majorUnits = minorUnits / Math.pow(10, decimals);

      // For values >= 1000, use compact notation
      if (Math.abs(majorUnits) >= 1000) {
        return new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency,
          notation: 'compact',
          maximumFractionDigits: 1,
        }).format(majorUnits);
      }

      // For smaller values, use standard formatting with no decimals
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
      }).format(majorUnits);
    };

    if (yAxisSvgRef.current) {
      const yAxisSvg = select(yAxisSvgRef.current);
      const rightPadding = 6;

      const yAxis = axisLeft(yScale)
        .ticks(5)
        .tickFormat((d) => formatYAxisValue(d as number));

      // Position axis using fixed yAxisWidth
      const yAxisGroup = yAxisSvg
        .append('g')
        .attr(
          'transform',
          `translate(${yAxisWidth - rightPadding},${dims.marginTop})`,
        );

      yAxisGroup
        .call(yAxis)
        .selectAll('text')
        .style('font-size', `${scaledFontSizes.yAxisTick}px`)
        .style('fill', 'var(--ion-text-color)');

      yAxisGroup.select('.domain').remove();
      yAxisGroup.selectAll('.tick line').remove();
    }

    // Add vertical crosshair line (hidden by default)
    const crosshair = g
      .append('line')
      .attr('class', 'crosshair')
      .attr('y1', 0)
      .attr('y2', dims.innerHeight)
      .attr('stroke', 'var(--ion-color-medium)')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '4,4')
      .style('opacity', 0)
      .style('pointer-events', 'none');

    // Add invisible overlay for hover detection (only if dimensions are valid)
    if (dims.innerWidth > 0 && dims.innerHeight > 0) {
      g.append('rect')
        .attr('class', 'hover-overlay')
        .attr('width', dims.innerWidth)
        .attr('height', dims.innerHeight)
        .style('fill', 'none')
        .style('pointer-events', 'all')
        .on('mousemove', (event) => {
          // Get mouse position relative to the group element
          const svgRect = svgElement.getBoundingClientRect();
          const xPos = event.clientX - svgRect.left - margins.left;

          if (xPos < 0 || xPos > dims.innerWidth) {
            crosshair.style('opacity', 0);
            setTooltipData({
              visible: false,
              position: { x: 0, y: 0 },
              data: null,
              accountName: null,
            });
            return;
          }

          // Find closest data point
          const xDate = xScale.invert(xPos);
          const bisectDate = (arr: ChartDataPoint[], date: Date) => {
            let left = 0;
            let right = arr.length - 1;
            while (left < right) {
              const mid = Math.floor((left + right) / 2);
              if (arr[mid].date < date) left = mid + 1;
              else right = mid;
            }
            return left;
          };
          const index = bisectDate(chartData, xDate);
          const d0 = chartData[index - 1];
          const d1 = chartData[index];
          const d =
            d1 && d0
              ? xDate.getTime() - d0.date.getTime() >
                d1.date.getTime() - xDate.getTime()
                ? d1
                : d0
              : d1 || d0;

          if (d) {
            // Calculate distance threshold - only show tooltip if mouse is close enough to data point
            const dataPointX = xScale(d.date);
            const distance = Math.abs(xPos - dataPointX);
            const threshold = dims.innerWidth / chartData.length / 2; // Half the distance between points

            if (distance <= threshold) {
              // Snap crosshair to the actual data point
              crosshair
                .attr('x1', dataPointX)
                .attr('x2', dataPointX)
                .style('opacity', 0.5);

              const container =
                svgElement.parentElement?.getBoundingClientRect();
              if (container) {
                // Find all transactions on this date for all accounts
                const dateKey = d.date.toISOString().split('T')[0];
                const allTransactionsOnDate: any[] = [];

                // Collect transactions from visible accounts for this date
                visibleAccounts.forEach((account) => {
                  const accountTransactions =
                    accountTransactionData.get(account.nm) || [];
                  const transactionsForDate = accountTransactions.filter(
                    (t) => t.date.toISOString().split('T')[0] === dateKey,
                  );
                  allTransactionsOnDate.push(
                    ...transactionsForDate.map((t) => ({
                      ...t,
                      accountName: account.nm,
                    })),
                  );
                });

                // Add transactions to the data point
                const dataWithTransactions = {
                  ...d,
                  allTransactions: allTransactionsOnDate,
                };

                setTooltipData({
                  visible: true,
                  position: {
                    x: event.clientX - container.left,
                    y: event.clientY - container.top,
                  },
                  data: dataWithTransactions as ChartDataPoint & {
                    allTransactions?: any[];
                  },
                  accountName: null,
                });
              }
            } else {
              // Hide tooltip and crosshair when not close to a data point
              crosshair.style('opacity', 0);
              setTooltipData({
                visible: false,
                position: { x: 0, y: 0 },
                data: null,
                accountName: null,
              });
            }
          }
        })
        .on('mouseleave', () => {
          crosshair.style('opacity', 0);
          setTooltipData({
            visible: false,
            position: { x: 0, y: 0 },
            data: null,
            accountName: null,
          });
        });
    }
  }, [
    svgElement,
    chartData,
    fontSize,
    scaledFontSizes,
    currency,
    visibleAccounts,
    accountColors,
    vizMode,
    accountTransactionData,
    dimensionsKey,
    yAxisWidth,
    totalLineColor,
  ]);

  // Handle hover effects
  useEffect(() => {
    if (!svgRef.current) return;

    const svg = select(svgRef.current);
    let highlightedId: string | null = null;

    if (hoveredLegendItem) {
      highlightedId = hoveredLegendItem.id;
    } else if (hoveredAccount) {
      highlightedId =
        hoveredAccount === 'total'
          ? 'total'
          : visibleAccounts.find((a) => a.nm === hoveredAccount)?.id || null;
    }

    // Update line opacities (visible accounts only)
    if (highlightedId === 'total') {
      svg.select('.line-total').style('opacity', 1).style('stroke-width', 4);
      visibleAccounts.forEach((account) => {
        svg.select(`.line-${account.id}`).style('opacity', 0.2);
      });
    } else if (highlightedId) {
      svg.select('.line-total').style('opacity', 0.2);
      visibleAccounts.forEach((account) => {
        svg
          .select(`.line-${account.id}`)
          .style('opacity', account.id === highlightedId ? 1 : 0.2)
          .style('stroke-width', account.id === highlightedId ? 3 : 2);
      });
    } else {
      svg.select('.line-total').style('opacity', 0.9).style('stroke-width', 3);
      visibleAccounts.forEach((account) => {
        svg
          .select(`.line-${account.id}`)
          .style('opacity', 0.8)
          .style('stroke-width', 2);
      });
    }
  }, [hoveredAccount, hoveredLegendItem, visibleAccounts]);

  // Handle legend hover - show crosshair and tooltip for individual events
  useEffect(() => {
    if (!svgElement || !hoveredLegendItem) {
      return;
    }

    // Check if this is an event child item
    if (
      hoveredLegendItem.id.includes('-event-') &&
      hoveredLegendItem.metadata
    ) {
      const { date, accountName, eventId } = hoveredLegendItem.metadata;

      // Find the transaction point for this specific event
      const accountTransactions = accountTransactionData.get(accountName);
      if (!accountTransactions) return;

      const transaction = accountTransactions.find((t) => t.id === eventId);
      if (!transaction) return;

      const svg = select(svgElement);
      const crosshair = svg.select('.crosshair');

      if (crosshair.empty()) return;

      // Get dimensions and scales
      const dimensions = dimensionsRef.current;
      const margins = {
        top: 20,
        right: dimensions.width < 768 ? 10 : 20,
        bottom: 60,
        left: 70,
      };
      const dims = calculateDimensions(
        dimensions.width,
        dimensions.height,
        margins,
      );

      const xScale = scaleTime()
        .domain([chartData[0].date, chartData[chartData.length - 1].date])
        .range([0, dims.innerWidth]);

      const allValues = chartData.flatMap((d) => {
        // Calculate visible total for this data point
        const visibleTotalForPoint = visibleAccounts.reduce((sum, account) => {
          const val = d[account.nm] as number;
          return sum + (typeof val === 'number' ? val : 0);
        }, 0);
        const values: number[] = [visibleTotalForPoint];
        visibleAccounts.forEach((account) => {
          const val = d[account.nm] as number;
          if (typeof val === 'number') values.push(val);
        });
        return values;
      });

      const yScale = createLinearScale(
        [Math.min(0, ...allValues), Math.max(...allValues)],
        [dims.innerHeight, 0],
      );

      // Position crosshair at the transaction date
      const xPos = xScale(DateUtils.toDateAtNoon(date));
      crosshair.attr('x1', xPos).attr('x2', xPos).style('opacity', 0.5);

      // Find or interpolate the balance at this date
      const transactionTime = DateUtils.toDateAtNoon(date).getTime();
      let balance = 0;

      // Find exact match or interpolate
      const exactMatch = chartData.find(
        (d) => Math.abs(d.date.getTime() - transactionTime) < 1000 * 60 * 60,
      );

      if (exactMatch) {
        balance = (exactMatch[accountName] as number) || 0;
      } else {
        // Interpolate
        let beforePoint: ChartDataPoint | null = null;
        let afterPoint: ChartDataPoint | null = null;

        for (let i = 0; i < chartData.length; i++) {
          const pointTime = chartData[i].date.getTime();
          if (pointTime <= transactionTime) {
            beforePoint = chartData[i];
          }
          if (pointTime > transactionTime && !afterPoint) {
            afterPoint = chartData[i];
            break;
          }
        }

        if (beforePoint && afterPoint) {
          const beforeTime = beforePoint.date.getTime();
          const afterTime = afterPoint.date.getTime();
          const ratio =
            (transactionTime - beforeTime) / (afterTime - beforeTime);
          const beforeBalance = (beforePoint[accountName] as number) || 0;
          const afterBalance = (afterPoint[accountName] as number) || 0;
          balance = beforeBalance + (afterBalance - beforeBalance) * ratio;
        } else if (beforePoint) {
          balance = (beforePoint[accountName] as number) || 0;
        } else if (afterPoint) {
          balance = (afterPoint[accountName] as number) || 0;
        }
      }

      // Find all transactions on this date for this account to show in tooltip
      const transactionsOnDate = accountTransactions.filter((t) => {
        const tDate = t.date.toISOString().split('T')[0];
        const eventDate = DateUtils.toDateAtNoon(date)
          .toISOString()
          .split('T')[0];
        return tDate === eventDate;
      });

      // Show tooltip with transaction details
      setTooltipData({
        visible: true,
        position: {
          x: xPos + margins.left,
          y: yScale(balance) + margins.top,
        },
        data: {
          date: DateUtils.toDateAtNoon(date),
          dateLabel: DateUtils.toDateAtNoon(date).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          }),
          total: 0,
          [accountName]: balance,
          transactions: transactionsOnDate, // Include all transactions for this date
        } as any,
        accountName: accountName,
      });

      return () => {
        // Hide crosshair and tooltip when hover ends
        crosshair.style('opacity', 0);
        setTooltipData({
          visible: false,
          position: { x: 0, y: 0 },
          data: null,
          accountName: null,
        });
      };
    }
  }, [
    hoveredLegendItem,
    svgElement,
    chartData,
    accountTransactionData,
    visibleAccounts,
  ]);

  // Chart rendering function for ChartLayout
  const renderChartContent = useCallback(
    (layoutDimensions: { width: number; height: number }) => {
      // Update dimensions ref and schedule re-render if changed
      if (
        dimensionsRef.current.width !== layoutDimensions.width ||
        dimensionsRef.current.height !== layoutDimensions.height
      ) {
        dimensionsRef.current = layoutDimensions;
        // Schedule state update after render to trigger D3 re-render
        queueMicrotask(() => setDimensionsKey((prev) => prev + 1));
      }

      const chartWidth = Math.max(0, layoutDimensions.width - yAxisWidth);
      const chartHeight = layoutDimensions.height;

      return (
        <div
          ref={chartContainerRef}
          style={{
            position: 'relative',
            width: '100%',
            height: '100%',
          }}
        >
          {/* Fixed Y-axis SVG */}
          <svg
            ref={yAxisSvgRef}
            width={yAxisWidth}
            height={chartHeight}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              zIndex: 2,
              backgroundColor: 'var(--ion-background-color)',
            }}
          />
          {/* Chart scroll container */}
          <div
            ref={zoomContainerRef}
            style={{
              position: 'absolute',
              top: 0,
              left: yAxisWidth,
              right: 0,
              bottom: 0,
              overflow: 'auto',
              WebkitOverflowScrolling: 'touch',
              overscrollBehavior: 'contain',
            }}
          >
            {/* Main chart SVG */}
            <svg
              ref={svgCallbackRef}
              width={chartWidth}
              height={chartHeight}
              style={{
                display: 'block',
                minWidth: chartWidth,
                transform: zoomLevel !== 1 ? `scale(${zoomLevel})` : undefined,
                transformOrigin: 'top left',
              }}
            />
            {/* Spacer for scroll container when zoomed */}
            {zoomLevel > 1 && (
              <div
                style={{
                  width: chartWidth * zoomLevel,
                  height: chartHeight * zoomLevel,
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>
          <D3Tooltip
            visible={tooltipData.visible}
            position={tooltipData.position}
            containerWidth={layoutDimensions.width}
            containerHeight={layoutDimensions.height}
          >
            {tooltipData.data && (
              <>
                <div
                  style={{
                    margin: 0,
                    fontWeight: 600,
                    marginBottom: '8px',
                    fontSize: `${scaledFontSizes.tooltip}px`,
                  }}
                >
                  {tooltipData.data.dateLabel}
                </div>
                {tooltipData.accountName ? (
                  // Single account hover - show balance and transactions
                  <>
                    <div
                      style={{
                        margin: '4px 0',
                        fontSize: `${scaledFontSizes.tooltip}px`,
                        fontWeight: 600,
                        color: 'var(--ion-text-color)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      <div
                        style={{
                          width: '12px',
                          height: '12px',
                          backgroundColor:
                            tooltipData.accountName === 'total'
                              ? totalLineColor
                              : accountColors(
                                  accounts
                                    .findIndex(
                                      (a) => a.nm === tooltipData.accountName,
                                    )
                                    .toString(),
                                ),
                          borderRadius: '2px',
                          flexShrink: 0,
                        }}
                      />
                      <span>
                        {tooltipData.accountName === 'total'
                          ? 'Total Balance'
                          : tooltipData.accountName}
                        :{' '}
                        {NumberUtils.formatCurrency(
                          tooltipData.accountName === 'total'
                            ? tooltipData.data.total
                            : (tooltipData.data[
                                tooltipData.accountName
                              ] as number),
                          currency,
                        )}
                      </span>
                    </div>

                    {/* Show individual transactions if available */}
                    {(tooltipData.data as any)?.transactions &&
                      (tooltipData.data as any).transactions.length > 0 && (
                        <>
                          {(() => {
                            // Group transactions by name and count occurrences
                            const nameCounts = new Map<string, number>();
                            (tooltipData.data as any).transactions.forEach(
                              (transaction: any) => {
                                const name = transaction.name || 'Unknown';
                                nameCounts.set(
                                  name,
                                  (nameCounts.get(name) || 0) + 1,
                                );
                              },
                            );

                            // Sort by count (descending) then by name
                            const sortedNames = Array.from(
                              nameCounts.entries(),
                            ).sort(
                              (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
                            );

                            const MAX_ITEMS = 3;
                            const displayItems = sortedNames.slice(
                              0,
                              MAX_ITEMS,
                            );
                            const remainingCount =
                              sortedNames.length - MAX_ITEMS;

                            return (
                              <>
                                {displayItems.map(([name, count], idx) => (
                                  <div
                                    key={idx}
                                    style={{
                                      margin: '1px 0 1px 12px',
                                      fontSize: `${scaledFontSizes.tooltip - 1}px`,
                                      color: 'var(--ion-text-color)',
                                    }}
                                  >
                                    • {name}
                                    {count > 1 ? ` (${count})` : ''}
                                  </div>
                                ))}
                                {remainingCount > 0 && (
                                  <div
                                    style={{
                                      margin: '1px 0 1px 12px',
                                      fontSize: `${scaledFontSizes.tooltip - 1}px`,
                                      color: 'var(--ion-color-medium)',
                                      fontStyle: 'italic',
                                    }}
                                  >
                                    ...and {remainingCount} more
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </>
                      )}
                  </>
                ) : (
                  // Show visible accounts when hovering via overlay
                  <>
                    <div
                      style={{
                        margin: '4px 0',
                        fontSize: `${scaledFontSizes.tooltip}px`,
                        fontWeight: 600,
                        color: 'var(--ion-text-color)',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                      }}
                    >
                      <div
                        style={{
                          width: '12px',
                          height: '12px',
                          backgroundColor: totalLineColor,
                          borderRadius: '2px',
                          flexShrink: 0,
                        }}
                      />
                      <span>
                        Total:{' '}
                        {NumberUtils.formatCurrency(
                          // Calculate visible total from tooltip data
                          visibleAccounts.reduce((sum, acc) => {
                            const val = tooltipData.data![acc.nm] as number;
                            return sum + (typeof val === 'number' ? val : 0);
                          }, 0),
                          currency,
                        )}
                      </span>
                    </div>
                    {visibleAccounts.slice(0, 5).map((account, index) => {
                      // Get transactions for this specific account
                      const accountTransactions =
                        (tooltipData.data as any)?.allTransactions?.filter(
                          (t: any) => t.accountName === account.nm,
                        ) || [];

                      // Only show accounts that have transactions on this date
                      if (accountTransactions.length === 0) {
                        return null;
                      }

                      return (
                        <div key={account.id}>
                          <div
                            style={{
                              margin: '2px 0',
                              fontSize: `${scaledFontSizes.tooltip}px`,
                              color: 'var(--ion-text-color)',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                            }}
                          >
                            <div
                              style={{
                                width: '12px',
                                height: '12px',
                                backgroundColor: accountColors(
                                  index.toString(),
                                ),
                                borderRadius: '2px',
                                flexShrink: 0,
                              }}
                            />
                            <span>
                              {account.nm}:{' '}
                              {NumberUtils.formatCurrency(
                                (tooltipData.data![account.nm] as number) || 0,
                                currency,
                              )}
                            </span>
                          </div>
                          {/* Show transactions for this account directly below it */}
                          {accountTransactions.length > 0 &&
                            (() => {
                              // Group transactions by name and count occurrences
                              const nameCounts = new Map<string, number>();
                              accountTransactions.forEach(
                                (transaction: any) => {
                                  const name = transaction.name || 'Unknown';
                                  nameCounts.set(
                                    name,
                                    (nameCounts.get(name) || 0) + 1,
                                  );
                                },
                              );

                              // Sort by count (descending) then by name
                              const sortedNames = Array.from(
                                nameCounts.entries(),
                              ).sort(
                                (a, b) =>
                                  b[1] - a[1] || a[0].localeCompare(b[0]),
                              );

                              const MAX_ITEMS = 3;
                              const displayItems = sortedNames.slice(
                                0,
                                MAX_ITEMS,
                              );
                              const remainingCount =
                                sortedNames.length - MAX_ITEMS;

                              return (
                                <>
                                  {displayItems.map(([name, count], idx) => (
                                    <div
                                      key={idx}
                                      style={{
                                        margin: '1px 0 1px 12px',
                                        fontSize: `${scaledFontSizes.tooltip - 1}px`,
                                        color: 'var(--ion-text-color)',
                                      }}
                                    >
                                      • {name}
                                      {count > 1 ? ` (${count})` : ''}
                                    </div>
                                  ))}
                                  {remainingCount > 0 && (
                                    <div
                                      style={{
                                        margin: '1px 0 1px 12px',
                                        fontSize: `${scaledFontSizes.tooltip - 1}px`,
                                        color: 'var(--ion-color-medium)',
                                        fontStyle: 'italic',
                                      }}
                                    >
                                      ...and {remainingCount} more
                                    </div>
                                  )}
                                </>
                              );
                            })()}
                        </div>
                      );
                    })}
                  </>
                )}
              </>
            )}
          </D3Tooltip>
        </div>
      );
    },
    [
      tooltipData,
      scaledFontSizes,
      svgCallbackRef,
      yAxisWidth,
      accountColors,
      visibleAccounts,
      currency,
      zoomLevel,
      zoomContainerRef,
    ],
  );

  // IMPORTANT: Use nonHeaderItemEvents to keep pay period boundaries consistent
  const today = DateUtils.toDateAtNoon(new Date());
  const { startDate, endDate } = getDateRangeForPeriod(
    selectedPeriod,
    today,
    nonHeaderItemEvents,
    categories,
    periodOffset,
  );
  const isCurrentPeriod = today >= startDate && today < endDate;
  const hasData = chartData.length > 0;

  // Empty state message
  const emptyMessage = isCurrentPeriod
    ? `No transactions recorded for ${getPeriodDisplayName(selectedPeriod, startDate, endDate, isCurrentPeriod)}`
    : `No transactions found for ${getPeriodDisplayName(selectedPeriod, startDate, endDate, isCurrentPeriod)}`;

  // Visualization mode - fixed to 'lines' only
  const modeSelector = null;

  // Legend content
  const legendContent = (
    <>
      {/* Legend Title */}
      <div
        style={{
          fontSize: `${scaledFontSizes.emptyStateSubtext}px`,
          fontWeight: '600',
          color: 'var(--ion-text-color)',
          padding: '0 16px 8px 16px', // Match TreeLegend's internal padding
          flexShrink: 0,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        {chartData.length > 0 && finalBalances && (
          <>
            <span>Total</span>
            <span>
              {NumberUtils.formatCurrency(visibleStartingTotal, currency)}{' '}
              → {NumberUtils.formatCurrency(visibleTotal, currency)}
            </span>
          </>
        )}
      </div>
      <TreeLegend
        items={legendItems}
        formatValue={(value) => NumberUtils.formatCurrency(value, currency)}
        onItemHover={setHoveredLegendItem}
        onItemDoubleClick={handleLegendDoubleClick}
        isMobile={isMobile}
        fontSize={scaledFontSizes.summaryValue}
      />
    </>
  );

  // Toggle account visibility
  const toggleAccountVisibility = (accountId: string) => {
    setHiddenAccountIds((prev) =>
      prev.includes(accountId)
        ? prev.filter((id) => id !== accountId)
        : [...prev, accountId],
    );
  };

  // Settings modal
  const renderSettingsModal = () => (
    <StandardModalLayout
      isOpen={isSettingsOpen}
      onClose={() => setIsSettingsOpen(false)}
      title="Chart Settings - Account Balances"
      hideSave
    >
      <IonList>
        <IonListHeader style={{ fontSize: '18px', fontWeight: 600 }}>
          General
        </IonListHeader>
        <ZoomControls
          zoomLevel={zoomLevel}
          canZoomIn={canZoomIn}
          canZoomOut={canZoomOut}
          isDefaultZoom={isDefaultZoom}
          onZoomIn={zoomIn}
          onZoomOut={zoomOut}
          onResetZoom={resetZoom}
          style={{ paddingLeft: '24px' }}
        />
        <IonListHeader style={{ fontSize: '18px', fontWeight: 600 }}>
          Visible Accounts
        </IonListHeader>
        {accounts.map((account) => (
          <IonItem
            key={account.id}
            button
            onClick={() => toggleAccountVisibility(account.id)}
          >
            <IonLabel>{account.nm}</IonLabel>
            <EBToggle
              slot="end"
              checked={!hiddenAccountIds.includes(account.id)}
            />
          </IonItem>
        ))}
      </IonList>
    </StandardModalLayout>
  );

  return (
    <>
      <ChartLayout
        legendHeader={legendHeader}
        modeSelector={modeSelector}
        chart={renderChartContent}
        legend={legendContent}
        isLoading={false}
        isEmpty={!hasData}
        emptyMessage={emptyMessage}
      />
      {renderSettingsModal()}
      <AccountEditModal
        isOpen={editingAccount !== null}
        onClose={() => setEditingAccount(null)}
        onSave={async (account) => {
          await budgetTrackerService.saveAccount(account);
          setEditingAccount(null);
        }}
        isEditing={true}
        account={editingAccount || undefined}
        isSaving={false}
      />
      <ItemEventEditModal
        isOpen={editingItemEvent !== null}
        onClose={() => setEditingItemEvent(null)}
        itemEvent={editingItemEvent || undefined}
        accounts={accounts}
        categories={categories}
      />
    </>
  );
};

export default D3AccountBalanceChart;
