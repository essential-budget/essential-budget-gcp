import React, {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
} from 'react';
import { IonContent, IonText } from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import { useVisibilityGate } from '@/core/hooks/useVisibilityGate';
import { useParams } from 'react-router-dom';
import { useNavigation } from '@/core/hooks/useNavigation';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { analyticsOutline, addOutline, checkmarkOutline } from 'ionicons/icons';
import DelayedSpinner from '@/core/components/DelayedSpinner';
import InfoPopover from '@/core/components/InfoPopover';
import { combineLatest } from 'rxjs';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { ROUTES } from '@/core/features/app/Routes';
import {
  FlowEvent,
  Account,
  Category,
  Budget,
  Flow,
  FlowEventStatus,
} from '@my-eb-app/shared/types/budget-tracker';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import { StorageUtils } from '@/core/utils/StorageUtils';
import { type EBToolbarItem } from '@/core/components/EBToolbar';
import { useBudgetPermission } from '@/features/budget-tracker/hooks';
import ResolveConfirmDialog from '@/features/budget-tracker/components/ResolveConfirmDialog';
import D3CashFlowChart from '../components/charts/D3CashFlowChart';
import D3CashFlowSankeyChart, {
  type SankeySelection,
  type D3CashFlowChartHandle,
} from '../components/charts/D3CashFlowSankeyChart';
import CategoryBreakdown3LevelChart, {
  type SunburstSelection,
  type CategoryBreakdown3LevelChartHandle,
} from '../components/charts/CategoryBreakdown3LevelChart';
import D3AccountBalanceChart from '../components/charts/D3AccountBalanceChart';
import D3UpcomingBillsChart, {
  type UpcomingExpenseSelection,
  type D3UpcomingBillsChartHandle,
} from '../components/charts/D3UpcomingBillsChart';
import SubscriptionsList from '../components/charts/SubscriptionsList';
import ChartToolbar from '../components/ChartToolbar';
import { PeriodType } from '../components/charts/PeriodSelector';
import OverviewReport from '@/features/receipts/reports/OverviewReport';
import SpendingReport from '@/features/receipts/reports/SpendingReport';
import PricesReport from '@/features/receipts/reports/PricesReport';
import StoresReport from '@/features/receipts/reports/StoresReport';
import AreaReport from '@/features/receipts/reports/AreaReport';
import RecapReport from '@/features/receipts/reports/RecapReport';
import {
  chartTypes,
  migrateReportId,
  isReceiptReport,
  gateBudgetReports,
} from '../constants/chartTypes';
import { extractIncomeDatesFromEvents } from '../utils/chartDataMerger';
import { usePlaidAccess } from '@/features/plaid';
import {
  ReconciliationDialog,
  useReconciliationLauncher,
} from '@/features/ai/transaction-analysis';
import AccountEditModal from '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal';
import CategoryEditModal from '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal';
import CategoryDeleteConfirmDialog from '@/features/budget-tracker/categories-mgmt/components/CategoryDeleteConfirmDialog';
import AccountDeleteConfirmDialog from '@/features/budget-tracker/accounts-mgmt/components/AccountDeleteConfirmDialog';
import FlowEditModal from '@/features/budget-tracker/items-mgmt/components/FlowEditModal';
import FlowEventEditModals from '../components/FlowEventEditModals';
import { useFlowEventEditing } from '../hooks/useFlowEventEditing';
import './ChartsPage.scss';
import '../components/charts/ChartLayout.scss';

interface RouteParams {
  budgetId: string;
  chartName?: string;
}

const DEFAULT_CHART = 'account-balance';
/** Where Reports lands when the budget has no structure: the receipt reports
 * are the only ones that work with scanned receipts alone. */
const RECEIPTS_DEFAULT_CHART = 'insights';

// Charts that support navigating to past periods (history)
// These charts load and display historical/resolved data
const CHARTS_WITH_HISTORY_SUPPORT = new Set([
  'cashflow-bars',
  'cashflow-sankey',
  'category',
  // The ranged receipt reports navigate to past periods through the same
  // arrows.
  'receipt-recap',
  'receipt-spending',
  'receipt-prices',
]);

/**
 * The receipt reports that take the standard date range control, with the
 * periods each supports (Pay Period is a budgeting concept the receipt
 * reports deliberately do not depend on) and the period to coerce to when
 * an unsupported one is selected. Receipt reports absent here (Overview,
 * Stores & Savings, Area Prices) are anchored to "now" and hide the range.
 */
const RECEIPT_RANGED_CHARTS: Record<
  string,
  { periods: PeriodType[]; fallback: PeriodType }
> = {
  'receipt-recap': { periods: ['monthly', 'yearly'], fallback: 'monthly' },
  'receipt-spending': {
    periods: ['monthly', 'quarterly', 'yearly'],
    fallback: 'monthly',
  },
  'receipt-prices': {
    periods: ['weekly', 'monthly', 'quarterly', 'yearly'],
    fallback: 'yearly',
  },
};
const ALL_PERIODS: PeriodType[] = [
  'daily',
  'weekly',
  'payperiod',
  'monthly',
  'quarterly',
  'yearly',
];

const ChartsPage: React.FC = () => {
  const { budgetTrackerService, isMobile } = useApp();
  const { budgetId, chartName } = useParams<RouteParams>();
  const { setConfig } = useAppHeaderConfig();
  const { navigate, replace } = useNavigation();
  const { request } = useApiRequest();
  const [resolveConfirmEvent, setResolveConfirmEvent] =
    useState<FlowEvent | null>(null);
  const { canUsePlaid: isPlaidAvailable } = usePlaidAccess();

  const [flows, setFlows] = useState<Flow[]>([]);

  const [selectedPeriod, setSelectedPeriod] = useState<PeriodType>('payperiod');
  const [periodOffset, setPeriodOffset] = useState<number>(0);
  const [flowEvents, setFlowEvents] = useState<FlowEvent[]>([]);
  const [nonResolvedEvents, setNonResolvedEvents] = useState<FlowEvent[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedBudget, setSelectedBudget] = useState<Budget | null>(null);

  // URL is the source of truth for selected chart
  // Detect subscriptions route (has its own path, not under /charts/:chartName)
  const isSubscriptionsRoute =
    window.location.pathname.endsWith('/subscriptions');
  // Fall back to default chart if subscriptions URL is accessed without access.
  // migrateReportId folds a bookmarked 'top-products' id into Insights so it
  // never renders a blank body (Plan 2 2.0b).
  const resolvedChartName = migrateReportId(chartName);
  const selectedChart =
    isSubscriptionsRoute && !isPlaidAvailable
      ? DEFAULT_CHART
      : isSubscriptionsRoute
        ? 'subscriptions'
        : resolvedChartName || DEFAULT_CHART;

  // Track if we've done URL normalization (entering via /reports without chartName)
  const hasNormalizedUrl = useRef(!!chartName || isSubscriptionsRoute);
  const [currency, setCurrency] = useState<string>('USD');
  const reconciliation = useReconciliationLauncher({
    plannerFlowEvents: nonResolvedEvents,
    initialDefaultMode: 'compare-budget',
  });
  const [dateRangeText, setDateRangeText] = useState<string>('');
  const [canGoPrevious, setCanGoPrevious] = useState<boolean>(false);
  const [canGoNext, setCanGoNext] = useState<boolean>(false);
  const [isDataLoaded, setIsDataLoaded] = useState<boolean>(false);

  /**
   * Does this budget have the structure the budget reports read? Same rule the
   * tab bar uses for Planner (accounts AND categories AND flows). The Reports
   * TAB is always reachable (owner, 2026-08-07) because the receipt reports need
   * none of it; the budget reports are gated here instead.
   */
  const hasBudgetStructure =
    accounts.length > 0 && categories.length > 0 && flows.length > 0;

  const filteredChartTypes = useMemo(() => {
    // Hide subscriptions report (WIP — re-enable when ready)
    const visible = chartTypes.filter((chart) => chart.id !== 'subscriptions');
    // Wait for the streams to emit before greying anything out, so the menu
    // never flashes "needs setup" on a budget that simply has not loaded.
    return gateBudgetReports(visible, !isDataLoaded || hasBudgetStructure);
  }, [isDataLoaded, hasBudgetStructure]);
  const [toolbarSettingsClick, setToolbarSettingsClick] = useState<
    (() => void) | null
  >(null);
  const [resolvedCount, setResolvedCount] = useState<number>(0);
  const [isHistoryLoading, setIsHistoryLoading] = useState<boolean>(false);

  // Sankey selection state
  const [sankeySelection, setSankeySelection] =
    useState<SankeySelection | null>(null);
  const cashFlowChartRef = useRef<D3CashFlowChartHandle>(null);

  // Sunburst selection state
  const [sunburstSelection, setSunburstSelection] =
    useState<SunburstSelection | null>(null);
  const sunburstChartRef = useRef<CategoryBreakdown3LevelChartHandle>(null);

  // Upcoming expenses selection state
  const [upcomingExpenseSelection, setUpcomingExpenseSelection] =
    useState<UpcomingExpenseSelection | null>(null);
  const upcomingExpensesChartRef = useRef<D3UpcomingBillsChartHandle>(null);

  // Modal states for Sankey actions
  const [isAddFlowModalOpen, setIsAddFlowModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [isSavingAccount, setIsSavingAccount] = useState(false);
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [deletingCategory, setDeletingCategory] = useState<Category | null>(
    null,
  );
  const [deletingAccount, setDeletingAccount] = useState<Account | null>(null);

  const { canEditContent } = useBudgetPermission();

  // The single flow-event / flow edit controller for this page. Rendered through
  // <FlowEventEditModals>, which bakes in the "Go to parent flow" bridge so it
  // can never be dropped. editFlowEvent/editFlow are useCallback-stable.
  const editing = useFlowEventEditing({
    budgetTrackerService,
    fullFlows: flows,
  });
  const { editFlowEvent, editFlow } = editing;

  // URL normalization: if entering via /reports without chartName, use saved chart or default
  // This only runs once on mount - not a bidirectional sync
  useEffect(() => {
    if (!hasNormalizedUrl.current && budgetId) {
      hasNormalizedUrl.current = true;
      StorageUtils.getSelectedChart().then((savedChart) => {
        // Fall back to default if saved chart is subscriptions but not available for this budget
        const chartToUse =
          savedChart === 'subscriptions' && !isPlaidAvailable
            ? DEFAULT_CHART
            : migrateReportId(savedChart) || DEFAULT_CHART;
        const normalizedRoute =
          chartToUse === 'subscriptions'
            ? ROUTES.BUDGET_TRACKER_REPORTS_SUBSCRIPTIONS.replace(
                ':budgetId',
                budgetId,
              )
            : ROUTES.BUDGET_TRACKER_REPORTS_CHART.replace(
                ':budgetId',
                budgetId,
              ).replace(':chartName', chartToUse);
        replace(normalizedRoute);
      });
    }
  }, [budgetId, replace, isPlaidAvailable]);

  /**
   * A budget report reached without budget structure (a bookmark, a saved
   * chart, or the tab's default) lands on the receipts Overview instead of the
   * "No Data Available" wall. Runs only after the streams emit, so it cannot
   * fire against a budget that has simply not loaded yet.
   */
  useEffect(() => {
    if (!budgetId || !isDataLoaded || hasBudgetStructure) return;
    if (isReceiptReport(selectedChart)) return;
    replace(
      ROUTES.BUDGET_TRACKER_REPORTS_CHART.replace(
        ':budgetId',
        budgetId,
      ).replace(':chartName', RECEIPTS_DEFAULT_CHART),
    );
  }, [budgetId, isDataLoaded, hasBudgetStructure, selectedChart, replace]);

  // Handle chart selection - navigates directly from click, no useEffect sync
  const handleChartSelect = useCallback(
    (chartId: string) => {
      // Reset to current period if switching to a chart that doesn't support history
      // while currently viewing a past period (offset < 0)
      if (!CHARTS_WITH_HISTORY_SUPPORT.has(chartId) && periodOffset < 0) {
        setPeriodOffset(0);
      }

      StorageUtils.saveSelectedChart(chartId);

      const route =
        chartId === 'subscriptions'
          ? ROUTES.BUDGET_TRACKER_REPORTS_SUBSCRIPTIONS.replace(
              ':budgetId',
              budgetId,
            )
          : ROUTES.BUDGET_TRACKER_REPORTS_CHART.replace(
              ':budgetId',
              budgetId,
            ).replace(':chartName', chartId);
      navigate(route);
    },
    [budgetId, navigate, periodOffset],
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

  // Each ranged receipt report supports a subset of periods: coerce an
  // unsupported one (from another chart or a saved preference) to that
  // report's default.
  useEffect(() => {
    const ranged = RECEIPT_RANGED_CHARTS[selectedChart];
    if (ranged && !ranged.periods.includes(selectedPeriod)) {
      setSelectedPeriod(ranged.fallback);
      setPeriodOffset(0);
    }
  }, [selectedChart, selectedPeriod]);

  const gate = useVisibilityGate();

  useEffect(() => {
    // Use combineLatest to ensure all core data arrives together
    // This prevents chart calculations with mismatched data
    const coreDataSubscription = combineLatest([
      budgetTrackerService.flows$,
      budgetTrackerService.accounts$,
      budgetTrackerService.categories$,
      budgetTrackerService.flowEvents$,
      budgetTrackerService.nonResolvedEvents$,
    ]).subscribe({
      next: ([itms, accts, cats, events, nonResolved]) =>
        // Snapshot emission: buffers latest-wins while this tab is hidden
        // (R-H2) so background SSE traffic does not re-render the charts.
        gate('coreData', () => {
          // Update all state atomically
          setFlows(itms || []);
          setAccounts(accts || []);
          setCategories(cats || []);
          setFlowEvents(events || []);
          setNonResolvedEvents(nonResolved || []);
          // Loaded means every stream has EMITTED (null = not yet loaded,
          // an empty array = loaded with no data). Requiring non-empty
          // arrays here left budgets without flows or categories on an
          // infinite spinner: the "No Data Available" empty state below
          // was unreachable.
          const loaded = itms !== null && accts !== null && cats !== null;
          setIsDataLoaded(loaded);
        }),
      error: (error) =>
        console.error('Error subscribing to chart data:', error),
    });

    // Budget subscription can remain separate as it doesn't affect chart calculations
    const budgetSubscription = budgetTrackerService.selectedBudget$.subscribe({
      next: (budget) =>
        gate('selectedBudget', () => {
          setSelectedBudget(budget);
          if (budget?.cur) {
            setCurrency(budget.cur);
          }
        }),
      error: (error) =>
        console.error('Error subscribing to selected budget:', error),
    });

    return () => {
      coreDataSubscription.unsubscribe();
      budgetSubscription.unsubscribe();
    };
  }, [budgetTrackerService]);

  // Account Balances is the only chart that reads event.totals, and
  // calculateFlowRunningTotals computes those over the non-resolved set, so it
  // is the only chart fed the filtered stream. Every other chart filters
  // status at its own point of use (Unresolved Expenses via getUpcomingBills,
  // the cash-flow charts and the sunburst by design: they merge resolved
  // history back in).
  const filteredEvents = useMemo(() => {
    if (selectedChart === 'account-balance') {
      return nonResolvedEvents;
    }
    return flowEvents;
  }, [nonResolvedEvents, flowEvents, selectedChart]);

  // Pay-period anchors from the FULL event list (resolved income included),
  // so every chart computes identical period boundaries whichever event
  // stream it receives (D12 of the retire-transaction-tracking plan).
  const payPeriodIncomeDates = useMemo(
    () => extractIncomeDatesFromEvents(flowEvents, categories),
    [flowEvents, categories],
  );

  const currentChartTitle = useMemo(() => {
    // Search in top-level charts
    const chart = chartTypes.find((c) => c.id === selectedChart);
    if (chart) return chart.name;

    // Search in children - return the child's own name (the specific report).
    for (const parent of chartTypes) {
      if (parent.children) {
        const child = parent.children.find((c) => c.id === selectedChart);
        if (child) return child.name;
      }
    }
    return '';
  }, [selectedChart]);

  // Get chart description for InfoPopover
  const chartDescription = useMemo(() => {
    switch (selectedChart) {
      case 'account-balance':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> How your account balances change
              over time based on your scheduled income and expenses.
            </p>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>History:</strong> This chart does NOT include completed
              transactions. It shows projected balances based on your scheduled
              flows.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Tip:</strong> Click the gear icon to hide accounts you
              don't want to see.
            </p>
          </>
        );
      case 'cashflow-bars':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> Your total income and expenses as
              bars, with a line showing your net cash flow (income minus
              expenses).
            </p>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>History:</strong> This chart includes transactions you've
              already resolved, shown with a striped pattern.
            </p>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>Jagged edges:</strong> When bar heights are normalized, a
              jagged top edge indicates that the bar's actual value extends
              beyond what's shown.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Tip:</strong> Click the gear icon to change how flows are
              grouped and what details are shown.
            </p>
          </>
        );
      case 'cashflow-sankey':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> How money flows from your income
              sources, through your accounts, to your expenses. The width of
              each flow shows how much money is moving.
            </p>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>History:</strong> This chart includes transactions you've
              already resolved, shown with a striped pattern.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Tip:</strong> Click on any part of the chart to select it,
              then use the toolbar to edit, pay, or resolve events.
            </p>
          </>
        );
      case 'category':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> How your spending breaks down.
              Rings run outward from your accounts to categories,
              sub-categories, flows, and individual events.
            </p>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>History:</strong> This chart includes transactions you've
              already completed (marked as resolved), showing your actual
              spending.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Note:</strong> Only expenses are shown in this chart.
            </p>
          </>
        );
      case 'insights':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> This month's receipt spending
              compared with the same days last month, your price trend, your
              potential savings, the biggest price movers, and your shareable
              recaps.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Data source:</strong> Receipts you scanned on the Receipts
              tab. Returns and receipts still being reviewed never count, and a
              number only appears once there is enough history behind it.
            </p>
          </>
        );
      case 'receipt-spending':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> What you actually paid on receipts
              each month (including tax), stacked by department or by store.
              Stacks always add up to the money that left your account.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Tip:</strong> Switch between Departments and Stores in the
              chart settings (the gear button). The date range control above
              sets the bar size (Monthly, Quarterly, or Yearly) and the arrows
              step through older periods; hover a bar for its breakdown.
            </p>
          </>
        );
      case 'receipt-prices':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> Every price you paid for a product
              over time, per unit (a 2-gallon jug and a 1-gallon jug compare
              fairly), with each dot a real purchase you can open.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Your area:</strong> If you share receipt prices, a shaded
              band shows the typical anonymous price range near you.
            </p>
            <p style={{ margin: '12px 0 0 0' }}>
              <strong>Tip:</strong> The date range control above zooms the chart
              (Weekly, Monthly, Quarterly, or Yearly); the side panel always
              covers your full history.
            </p>
          </>
        );
      case 'receipt-stores':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> For each product you buy
              repeatedly, what each of your stores typically charges (and the
              area price when you share), plus an estimate of what buying at the
              cheapest source would save per year at your usual quantities.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Honesty note:</strong> Estimates come only from your
              observed purchases; a product with too little history says so
              instead of guessing.
            </p>
          </>
        );
      case 'receipt-area':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> Typical prices shoppers in your
              area pay for common products, and how those prices moved over the
              last six months. Use the gear to switch between your ZIP code,
              city, state, and country.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Privacy:</strong> This report unlocks when you share your
              receipt prices. Everything is anonymous, and an area only
              publishes once enough different contributors are in it, so no
              one's individual prices can ever be picked out.
            </p>
          </>
        );
      case 'receipt-recap':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> A fun, shareable recap of your
              scanned receipts for one period: your top products, price movers,
              and highlights. Pick Monthly or Yearly above the chart and use the
              arrows to move between periods.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Sharing:</strong> The Share button renders an image in
              your theme's colors. No receipt images or budget details leave the
              app.
            </p>
          </>
        );
      case 'unresolved-expenses':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> Your upcoming bills and expenses
              that haven't been paid yet, sorted by due date.
            </p>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>History:</strong> This chart does NOT include completed
              transactions. It only shows what you still need to pay.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Tip:</strong> Red bars are overdue, yellow bars are due
              within 3 days, blue bars within 7, and green bars are further out.
            </p>
          </>
        );
      case 'subscriptions':
        return (
          <>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>What it shows:</strong> Recurring charges detected from
              your connected bank accounts, like subscriptions and monthly
              bills.
            </p>
            <p style={{ margin: '0 0 12px 0' }}>
              <strong>Data source:</strong> Plaid analyzes your transaction
              history to identify recurring patterns. This may take a few days
              after connecting a new account.
            </p>
            <p style={{ margin: 0 }}>
              <strong>Tip:</strong> Use the refresh button to check for newly
              detected subscriptions.
            </p>
          </>
        );
      default:
        return 'Select a chart to see more information.';
    }
  }, [selectedChart]);

  // Price History re-aims the toolbar when a product is selected (tightest
  // zoom showing its whole history). Unlike handlePeriodChange this does NOT
  // persist the period as the user's saved preference: it is view state the
  // report chose, not a choice the user made.
  const handleAutoFitPeriod = useCallback(
    (period: PeriodType, offset: number) => {
      setSelectedPeriod(period);
      setPeriodOffset(offset);
    },
    [],
  );

  // Handle period navigation
  const handlePreviousPeriod = () => {
    setPeriodOffset(periodOffset - 1);
  };

  const handleGoToToday = () => {
    setPeriodOffset(0);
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

  // Handle Sankey selection change
  const handleSankeySelectionChange = useCallback(
    (selection: SankeySelection | null) => {
      setSankeySelection(selection);
    },
    [],
  );

  // Handle Sunburst selection change
  const handleSunburstSelectionChange = useCallback(
    (selection: SunburstSelection | null) => {
      setSunburstSelection(selection);
    },
    [],
  );

  // Handle Upcoming Expenses selection change
  const handleUpcomingExpenseSelectionChange = useCallback(
    (selection: UpcomingExpenseSelection | null) => {
      setUpcomingExpenseSelection(selection);
    },
    [],
  );

  // Handle double-click on upcoming expense to edit. The controller selects the
  // event in the service and opens the shared modal (which now supplies the
  // previously-missing "Go to parent flow" bridge for this chart).
  const handleUpcomingExpenseDoubleClick = useCallback(
    (event: FlowEvent) => {
      editFlowEvent(event);
    },
    [editFlowEvent],
  );

  // Handle click on chart container background to deselect
  // Only deselect if clicking directly on the container, not on chart elements or modals

  const handleChartContainerClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;

      // Don't deselect if clicking inside a modal (modals are portaled but events still bubble)
      if (target.closest('ion-modal')) {
        return;
      }

      // Don't deselect if clicking on chart segment paths (let D3 handle segment clicks)
      // But DO deselect if clicking on SVG background or other non-segment areas
      if (target.tagName.toLowerCase() === 'path') {
        return;
      }

      if (selectedChart === 'cashflow-sankey') {
        cashFlowChartRef.current?.deselect();
      } else if (selectedChart === 'category') {
        sunburstChartRef.current?.deselect();
      } else if (selectedChart === 'unresolved-expenses') {
        upcomingExpensesChartRef.current?.deselect();
      }
    },
    [selectedChart],
  );

  // Action handlers for Sankey toolbar
  const handleAddFlow = useCallback(() => {
    budgetTrackerService.selectFlow(null);
    setIsAddFlowModalOpen(true);
  }, [budgetTrackerService]);

  const handlePayEvent = useCallback(async () => {
    const selection =
      sankeySelection || sunburstSelection || upcomingExpenseSelection;
    if (!selection?.entity) return;
    // History items (sunburst only) cannot be paid
    if ('fromHistory' in selection && selection.fromHistory) return;
    if (selection.type === 'itemEvent' || selection.type === 'event') {
      const flowEvent = selection.entity as FlowEvent;
      budgetTrackerService.selectFlowEvent(flowEvent);
      await request((opts) => budgetTrackerService.payFlowEvent(opts), {
        context:
          flowEvent.sts === FlowEventStatus.Paid
            ? 'mark as unpaid'
            : 'mark as paid',
        awaitSSEConfirmation: true,
      });
    }
  }, [
    sankeySelection,
    sunburstSelection,
    upcomingExpenseSelection,
    budgetTrackerService,
    request,
  ]);

  const handleResolveEvent = useCallback(async () => {
    const selection =
      sankeySelection || sunburstSelection || upcomingExpenseSelection;
    if (!selection?.entity) {
      return;
    }
    // History items (sunburst only) cannot be resolved
    if ('fromHistory' in selection && selection.fromHistory) {
      return;
    }
    if (selection.type === 'itemEvent' || selection.type === 'event') {
      const event = selection.entity as FlowEvent;

      // Validate event has required data for resolve
      if (!event.schId) {
        console.error('[ChartsPage] Cannot resolve event: missing schId', {
          eventId: event.id,
          itemId: event.item?.id,
          pos: event.pos,
        });
        return;
      }

      if (budgetTrackerService.needsBalanceConfirmation(event)) {
        setResolveConfirmEvent(event);
      } else {
        budgetTrackerService.selectFlowEvent(event);
        await new Promise((resolve) => setTimeout(resolve, 50));
        await request((opts) => budgetTrackerService.resolveFlowEvent(opts), {
          context: 'resolve',
          optimistic: true,
          awaitSSEConfirmation: true,
        });
      }
    }
  }, [
    sankeySelection,
    sunburstSelection,
    upcomingExpenseSelection,
    budgetTrackerService,
    request,
  ]);

  const handleEditSelection = useCallback(() => {
    const selection =
      sankeySelection || sunburstSelection || upcomingExpenseSelection;
    if (!selection || !selection.entity) return;

    // History items (sunburst only) are handled by HistoryViewModal in the chart component
    if ('fromHistory' in selection && selection.fromHistory) return;

    switch (selection.type) {
      case 'account':
        setEditingAccount(selection.entity as Account);
        break;
      case 'category':
      case 'subcategory':
        setEditingCategory(selection.entity as Category);
        break;
      case 'item':
        editFlow(selection.entity as Flow);
        break;
      case 'itemEvent':
      case 'event':
        // The controller selects the event in the service (required for resolve/
        // pay) and opens the shared modal.
        editFlowEvent(selection.entity as FlowEvent);
        break;
    }
  }, [
    sankeySelection,
    sunburstSelection,
    upcomingExpenseSelection,
    editFlow,
    editFlowEvent,
  ]);

  const handleDeleteSelection = useCallback(async () => {
    const selection =
      sankeySelection || sunburstSelection || upcomingExpenseSelection;
    if (!selection) return;

    // Cannot delete flows from history (sunburst only) or with missing entity data
    if (!selection.entity) return;
    if ('fromHistory' in selection && selection.fromHistory) return;

    switch (selection.type) {
      case 'account':
        // Show confirmation dialog for accounts (handles item reassignment warning)
        setDeletingAccount(selection.entity as Account);
        return; // Don't clear selection yet - dialog will handle it
      case 'category':
      case 'subcategory':
        // Show confirmation dialog for categories (handles subcategory checks and item reassignment)
        setDeletingCategory(selection.entity as Category);
        return; // Don't clear selection yet - dialog will handle it
      case 'item': {
        const flow = selection.entity as Flow;
        const flowName = flow.nm;
        await request(
          (opts) => budgetTrackerService.deleteFlow(flow.id!, opts),
          {
            context: 'delete flow',
            successMessage: `Flow "${flowName}" deleted`,
            optimistic: true,
            awaitSSEConfirmation: true,
          },
        );
        break;
      }
      case 'itemEvent':
      case 'event': {
        const event = selection.entity as FlowEvent;
        const eventName = event.nm || event.item?.nm || 'Event';
        await request(
          (opts) => budgetTrackerService.deleteFlowEvent(event, opts),
          {
            context: 'delete event',
            successMessage: `Event "${eventName}" deleted`,
            optimistic: true,
            awaitSSEConfirmation: true,
          },
        );
        break;
      }
    }
    setSankeySelection(null);
    setSunburstSelection(null);
    setUpcomingExpenseSelection(null);
  }, [
    sankeySelection,
    sunburstSelection,
    upcomingExpenseSelection,
    budgetTrackerService,
    request,
  ]);

  // Modal save handlers
  const handleSaveAccount = useCallback(
    async (account: Account) => {
      setIsSavingAccount(true);
      await request(
        (opts) => budgetTrackerService.saveAccount(account, false, opts),
        {
          context: 'save account',
          awaitSSEConfirmation: true,
          onSuccess: () => setEditingAccount(null),
          onSettled: () => setIsSavingAccount(false),
        },
      );
    },
    [budgetTrackerService, request],
  );

  const handleSaveCategory = useCallback(
    async (category: Category) => {
      setIsSavingCategory(true);
      await request(
        (opts) => budgetTrackerService.saveCategory(category, false, opts),
        {
          context: 'save category',
          awaitSSEConfirmation: true,
          onSuccess: () => setEditingCategory(null),
          onSettled: () => setIsSavingCategory(false),
        },
      );
    },
    [budgetTrackerService, request],
  );

  const handleDeleteCategoryConfirm = useCallback(
    async (replacementCategoryId?: string) => {
      if (!deletingCategory) return;
      const categoryName = deletingCategory.nm;
      await request(
        (opts) =>
          budgetTrackerService.deleteCategory(
            deletingCategory.id!,
            replacementCategoryId,
            opts,
          ),
        {
          context: 'delete category',
          successMessage: `Category "${categoryName}" deleted`,
          optimistic: true,
          awaitSSEConfirmation: true,
          onSuccess: () => {
            setDeletingCategory(null);
            setSankeySelection(null);
            setSunburstSelection(null);
            setUpcomingExpenseSelection(null);
          },
        },
      );
    },
    [deletingCategory, budgetTrackerService, request],
  );

  const handleDeleteAccountConfirm = useCallback(
    async (replacementAccountId?: string) => {
      if (!deletingAccount) return;

      // Check if this is the last account - if so, redirect to setup after deletion
      const isLastAccount = accounts.length === 1;
      const accountName = deletingAccount.nm;

      await request(
        (opts) =>
          budgetTrackerService.deleteAccount(
            deletingAccount.id!,
            replacementAccountId,
            opts,
          ),
        {
          context: 'delete account',
          successMessage: `Account "${accountName}" deleted`,
          optimistic: true,
          awaitSSEConfirmation: true,
          onSuccess: () => {
            setDeletingAccount(null);
            setSankeySelection(null);
            setSunburstSelection(null);
            setUpcomingExpenseSelection(null);

            // Redirect to setup tab if last account was deleted
            if (isLastAccount && budgetId) {
              const setupRoute = ROUTES.BUDGET_TRACKER_SETUP.replace(
                ':budgetId',
                budgetId,
              );
              navigate(setupRoute);
            }
          },
        },
      );
    },
    [
      deletingAccount,
      accounts.length,
      budgetTrackerService,
      budgetId,
      navigate,
      request,
    ],
  );

  // User-facing labels for the chart-internal selection discriminators. The
  // discriminator strings themselves ('item'/'itemEvent'/...) are chart
  // internals (out of the rename's scope), but the toolbar copy must say
  // Flow, not leak them ("Edit itemEvent").
  const selectionTypeLabel = (type: string): string =>
    ({
      item: 'Flow',
      itemEvent: 'Flow Event',
      event: 'Event',
      category: 'Category',
      subcategory: 'Subcategory',
      account: 'Account',
    })[type] ?? type;

  // Build right toolbar items for charts with selection support (Cash Flow, Sunburst, Upcoming Expenses)
  const chartRightItems = useMemo((): EBToolbarItem[] | undefined => {
    // Get the active selection based on the current chart
    // Both cashflow-bars and cashflow-sankey use sankeySelection
    const activeSelection =
      selectedChart === 'cashflow-sankey' || selectedChart === 'cashflow-bars'
        ? sankeySelection
        : selectedChart === 'category'
          ? sunburstSelection
          : selectedChart === 'unresolved-expenses'
            ? upcomingExpenseSelection
            : null;

    // Subscriptions chart: no selection-based toolbar items
    if (selectedChart === 'subscriptions') {
      return undefined;
    }

    // Only show toolbar items for charts that support selection
    if (
      selectedChart !== 'cashflow-sankey' &&
      selectedChart !== 'cashflow-bars' &&
      selectedChart !== 'category' &&
      selectedChart !== 'unresolved-expenses'
    ) {
      return undefined;
    }

    const isEventSelected =
      activeSelection?.type === 'itemEvent' ||
      activeSelection?.type === 'event';
    const selectedEvent = isEventSelected
      ? (activeSelection?.entity as FlowEvent)
      : null;
    // Check if selected event is from history (resolved) - these cannot be modified
    const isFromHistory = selectedEvent?.fromHistory === true;
    const canResolve = isEventSelected && selectedEvent && !isFromHistory;
    const payActionLabel = isFromHistory
      ? 'Cannot modify resolved event'
      : selectedEvent?.sts === FlowEventStatus.Paid
        ? 'Mark Event as Unpaid'
        : 'Mark Event as Paid';

    return [
      {
        id: 'add-item',
        icon: addOutline,
        label: 'Add Flow',
        onClick: handleAddFlow,
        disabled: !canEditContent,
      },
      {
        id: 'pay',
        icon: checkmarkOutline,
        label: payActionLabel,
        onClick: handlePayEvent,
        disabled: !canEditContent || !isEventSelected || isFromHistory,
      },
      {
        id: 'resolve',
        icon: '/assets/icons/circle-check-big.svg',
        label: isFromHistory ? 'Cannot modify resolved event' : 'Resolve Event',
        onClick: handleResolveEvent,
        disabled: !canEditContent || !canResolve,
      },
      {
        id: 'edit',
        icon: '/assets/icons/pencil.svg',
        label: isFromHistory
          ? 'Cannot modify resolved event'
          : activeSelection
            ? `Edit ${selectionTypeLabel(activeSelection.type)}`
            : 'Edit',
        onClick: handleEditSelection,
        disabled: !canEditContent || !activeSelection || isFromHistory,
      },
      {
        id: 'delete',
        icon: 'Trash',
        isLucideIcon: true,
        label: isFromHistory
          ? 'Cannot modify resolved event'
          : activeSelection
            ? `Delete ${selectionTypeLabel(activeSelection.type)}`
            : 'Delete',
        onClick: handleDeleteSelection,
        disabled: !canEditContent || !activeSelection || isFromHistory,
      },
    ];
  }, [
    selectedChart,
    sankeySelection,
    sunburstSelection,
    upcomingExpenseSelection,
    canEditContent,
    budgetTrackerService,
    handleAddFlow,
    handlePayEvent,
    handleResolveEvent,
    handleEditSelection,
    handleDeleteSelection,
  ]);

  // Reset resolved count and selection when switching charts
  useEffect(() => {
    setResolvedCount(0);
    setSankeySelection(null);
    setSunburstSelection(null);
    setUpcomingExpenseSelection(null);
  }, [selectedChart]);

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

  // Legend header - contains chart title and info popover (used in legend for both mobile and desktop)
  const legendHeader = (
    <div style={{ marginBottom: isMobile ? '0.25em' : '0.75em' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5em',
        }}
      >
        <h2 className={`chart-legend-title${isMobile ? ' mobile' : ''}`}>
          {currentChartTitle}
        </h2>
        <InfoPopover content={chartDescription} iconSize={isMobile ? 18 : 20} />
      </div>
      {resolvedCount > 0 && (
        <p
          style={{
            margin: '0.25em 0 0 0',
            fontSize: '0.85em',
            fontWeight: 400,
            color: 'var(--ion-color-medium)',
          }}
        >
          {resolvedCount} resolved
        </p>
      )}
    </div>
  );

  const renderChart = () => {
    switch (selectedChart) {
      case 'insights':
        return (
          <OverviewReport
            key="insights"
            budgetId={budgetId}
            currency={currency}
            legendHeader={legendHeader}
          />
        );
      case 'receipt-spending':
        return (
          <SpendingReport
            key="receipt-spending"
            budgetId={budgetId}
            currency={currency}
            legendHeader={legendHeader}
            onToolbarSettingsClick={setToolbarSettingsClick}
            selectedPeriod={selectedPeriod}
            periodOffset={periodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
          />
        );
      case 'receipt-prices':
        return (
          <PricesReport
            key="receipt-prices"
            budgetId={budgetId}
            currency={currency}
            legendHeader={legendHeader}
            onToolbarSettingsClick={setToolbarSettingsClick}
            selectedPeriod={selectedPeriod}
            periodOffset={periodOffset}
            onAutoFitPeriod={handleAutoFitPeriod}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
          />
        );
      case 'receipt-stores':
        return (
          <StoresReport
            key="receipt-stores"
            budgetId={budgetId}
            currency={currency}
            legendHeader={legendHeader}
          />
        );
      case 'receipt-area':
        return (
          <AreaReport
            key="receipt-area"
            budgetId={budgetId}
            currency={currency}
            legendHeader={legendHeader}
            onToolbarSettingsClick={setToolbarSettingsClick}
          />
        );
      case 'receipt-recap':
        return (
          <RecapReport
            key="receipt-recap"
            budgetId={budgetId}
            currency={currency}
            legendHeader={legendHeader}
            selectedPeriod={selectedPeriod}
            periodOffset={periodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
          />
        );
      case 'cashflow-bars':
        return (
          <D3CashFlowChart
            key="cashflow-bars"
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
            onResolvedCountChange={setResolvedCount}
            onLoadingStateChange={setIsHistoryLoading}
            onSelectionChange={handleSankeySelectionChange}
            legendHeader={legendHeader}
          />
        );
      case 'cashflow-sankey':
        return (
          <D3CashFlowSankeyChart
            key="cashflow-sankey"
            ref={cashFlowChartRef}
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
            onResolvedCountChange={setResolvedCount}
            onLoadingStateChange={setIsHistoryLoading}
            onSelectionChange={handleSankeySelectionChange}
            legendHeader={legendHeader}
          />
        );
      case 'category':
        return (
          <CategoryBreakdown3LevelChart
            ref={sunburstChartRef}
            key="category"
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
            onSelectionChange={handleSunburstSelectionChange}
            onLoadingStateChange={setIsHistoryLoading}
            legendHeader={legendHeader}
          />
        );
      case 'account-balance':
        return (
          <D3AccountBalanceChart
            key="account-balance"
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
            legendHeader={legendHeader}
            payPeriodIncomeDates={payPeriodIncomeDates}
          />
        );
      case 'unresolved-expenses':
        return (
          <D3UpcomingBillsChart
            ref={upcomingExpensesChartRef}
            key="unresolved-expenses"
            itemEvents={filteredEvents}
            categories={categories}
            accounts={accounts}
            currency={currency}
            selectedPeriod={selectedPeriod}
            onPeriodChange={handlePeriodChange}
            periodOffset={periodOffset}
            onPeriodOffsetChange={setPeriodOffset}
            onDateRangeChange={setDateRangeText}
            onNavigationStateChange={handleNavigationStateChange}
            onToolbarSettingsClick={setToolbarSettingsClick}
            legendHeader={legendHeader}
            onSelectionChange={handleUpcomingExpenseSelectionChange}
            onEventDoubleClick={handleUpcomingExpenseDoubleClick}
            onAccountDoubleClick={setEditingAccount}
            payPeriodIncomeDates={payPeriodIncomeDates}
          />
        );
      case 'subscriptions':
        return (
          <SubscriptionsList
            key="subscriptions"
            currency={currency}
            legendHeader={legendHeader}
          />
        );
      default:
        return null;
    }
  };

  // Show loading state while data is being fetched
  // This prevents showing error states during initial load
  if (!isDataLoaded || !selectedBudget) {
    return (
      <IonContent>
        <DelayedSpinner />
      </IonContent>
    );
  }

  // Show empty state for charts that need budget data
  // Subscriptions chart doesn't need budget events (data comes from Plaid)
  if (
    filteredEvents.length === 0 &&
    selectedChart !== 'subscriptions' &&
    !isReceiptReport(selectedChart)
  ) {
    return (
      <IonContent>
        <div className="charts-empty-state">
          <Icon ionIcon={analyticsOutline} />
          <IonText>
            <h2>No Data Available</h2>
            <p>Add flows to your budget to see charts</p>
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
          chartTypes={filteredChartTypes}
          selectedPeriod={selectedPeriod}
          onPeriodChange={handlePeriodChange}
          dateRangeText={dateRangeText}
          onPreviousPeriod={handlePreviousPeriod}
          onNextPeriod={handleNextPeriod}
          canGoPrevious={canGoPrevious}
          canGoNext={canGoNext}
          disabled={
            (filteredEvents.length === 0 && !isReceiptReport(selectedChart)) ||
            isHistoryLoading
          }
          onSettingsClick={toolbarSettingsClick ?? undefined}
          excludePeriods={
            RECEIPT_RANGED_CHARTS[selectedChart]
              ? ALL_PERIODS.filter(
                  (p) =>
                    !RECEIPT_RANGED_CHARTS[selectedChart].periods.includes(p),
                )
              : ['daily']
          }
          showForecastPeriod={
            selectedChart !== 'subscriptions' && !isReceiptReport(selectedChart)
          }
          onGoToToday={handleGoToToday}
          isAtToday={periodOffset === 0}
          rightItems={chartRightItems}
          hideDateRange={
            selectedChart === 'subscriptions' ||
            (isReceiptReport(selectedChart) &&
              !RECEIPT_RANGED_CHARTS[selectedChart])
          }
          onReconcile={
            // Same rule as the Planner toolbar: edit access, nothing else.
            // ChartToolbar renders this item whenever the handler is present
            // and applies no gate of its own, so the gate must live here.
            canEditContent ? () => reconciliation.open() : undefined
          }
        />
        <div
          className="chart-full-container"
          onClick={handleChartContainerClick}
        >
          {renderChart()}
        </div>
      </div>

      {/* Reconciliation dialog. Same modes/configuration as the planner toolbar so
          the experience is identical regardless of launch point. Lazy-mounted: its
          internal usePlaidAccounts() would otherwise fire /api/plaid/accounts on
          every Charts entry, not just when the user actually opens reconciliation. */}
      {reconciliation.isOpen && (
        <ReconciliationDialog
          isOpen={reconciliation.isOpen}
          onClose={reconciliation.close}
          availableModes={['auto-resolve', 'compare-budget']}
          defaultMode={reconciliation.defaultMode}
          budgetId={budgetId}
          budgetAccounts={accounts}
          plannerFlowEvents={nonResolvedEvents}
          // The budget's own flag, not usePlaidAccess's premium-gated
          // canUsePlaid: this drives the Bring Your Own AI refusal on
          // bank-derived data. See the matching note on PlannerPage.
          budgetHasPlaidData={selectedBudget?.plaid === true}
          accounts={accounts}
          categories={categories}
          flows={flows}
          currency={currency}
          onConfirm={reconciliation.onConfirm}
          onLoadingChange={reconciliation.onLoadingChange}
          aiLoading={reconciliation.aiLoading}
          aiLoadingMessage={reconciliation.aiLoadingMessage}
        />
      )}

      {/* Sankey action modals */}
      <FlowEditModal
        isOpen={isAddFlowModalOpen}
        onClose={() => setIsAddFlowModalOpen(false)}
        accounts={accounts}
        categories={categories}
      />

      <AccountEditModal
        isOpen={!!editingAccount}
        onClose={() => setEditingAccount(null)}
        onSave={handleSaveAccount}
        isEditing={!!editingAccount?.id}
        account={editingAccount || undefined}
        isSaving={isSavingAccount}
      />

      <CategoryEditModal
        isOpen={!!editingCategory}
        onClose={() => setEditingCategory(null)}
        onSave={handleSaveCategory}
        isEditing={!!editingCategory?.id}
        category={editingCategory || undefined}
        isSaving={isSavingCategory}
      />

      {deletingCategory && (
        <CategoryDeleteConfirmDialog
          isOpen={!!deletingCategory}
          onClose={() => setDeletingCategory(null)}
          onConfirm={handleDeleteCategoryConfirm}
          category={deletingCategory}
        />
      )}

      {deletingAccount && (
        <AccountDeleteConfirmDialog
          isOpen={!!deletingAccount}
          onClose={() => setDeletingAccount(null)}
          onConfirm={handleDeleteAccountConfirm}
          account={deletingAccount}
        />
      )}

      <FlowEventEditModals
        controller={editing}
        accounts={accounts}
        categories={categories}
      />

      <ResolveConfirmDialog
        isOpen={!!resolveConfirmEvent}
        onClose={() => setResolveConfirmEvent(null)}
        onAddTransaction={() => {
          const event = resolveConfirmEvent;
          // Close the resolve-confirm modal first, then open the event in
          // the shared edit modal via the controller.
          setResolveConfirmEvent(null);
          if (event) {
            editFlowEvent(event);
          }
        }}
        onResolveAnyway={async () => {
          const event = resolveConfirmEvent;
          setResolveConfirmEvent(null);
          if (event) {
            budgetTrackerService.selectFlowEvent(event);
            await new Promise((resolve) => setTimeout(resolve, 50));
            await request(
              (opts) => budgetTrackerService.resolveFlowEvent(opts),
              {
                context: 'resolve',
                optimistic: true,
                awaitSSEConfirmation: true,
              },
            );
          }
        }}
      />
    </IonContent>
  );
};

export default ChartsPage;
