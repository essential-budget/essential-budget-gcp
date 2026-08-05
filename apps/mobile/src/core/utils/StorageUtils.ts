// src/utils/StorageUtils.ts
import { Preferences } from '@capacitor/preferences';
import { PlannerHeaderType } from '@my-eb-app/shared/types/budget-tracker';
import type { ImagenQuality } from '@my-eb-app/shared/schemas/budget-tracker';

const PLANNER_COLUMNS_KEY = 'planner-visible-columns';
const PLANNER_HEADER_TYPE_KEY = 'planner-header-type';
const PLANNER_FORECAST_MONTHS_KEY = 'planner-forecast-months';
const PLANNER_VIEW_MODE_KEY = 'plannerViewMode';
const CHARTS_PERIOD_TYPE_KEY = 'charts-period-type';
const SANKEY_SETTINGS_KEY = 'sankey-chart-settings';
const SUNBURST_SETTINGS_KEY = 'sunburst-chart-settings';
const IMAGEN_QUALITY_KEY = 'imagen-quality';
const ACCOUNT_BALANCE_SETTINGS_KEY = 'account-balance-chart-settings';
const CASH_FLOW_BAR_SETTINGS_KEY = 'cash-flow-bar-chart-settings';
const UNPAID_EXPENSES_SETTINGS_KEY = 'unresolved-expenses-chart-settings';
const RECEIPT_SPENDING_SETTINGS_KEY = 'receipt-spending-chart-settings';
const RECEIPT_PRICES_SETTINGS_KEY = 'receipt-prices-chart-settings';
const CACHED_THEME_KEY = 'cached-theme-data';
const SELECTED_CHART_KEY = 'selected-chart';
const BUDGET_CLICK_DESTINATION_KEY = 'budget-click-destination';

export const StorageUtils = {
  /**
   * Synchronous get from localStorage - use for initial state to prevent flash
   * Capacitor Preferences stores values with 'CapacitorStorage.' prefix on web
   */
  getSync: (key: string): string | null => {
    if (typeof localStorage === 'undefined') return null;
    try {
      // Try Capacitor's prefixed key first, then plain key
      return (
        localStorage.getItem(`CapacitorStorage.${key}`) ??
        localStorage.getItem(key)
      );
    } catch {
      return null;
    }
  },

  /**
   * Get planner view mode synchronously for initial render (prevents icon flash)
   * Returns 'grid' or 'calendar', defaults to 'grid'
   */
  getPlannerViewModeSync: (): 'grid' | 'calendar' => {
    const value = StorageUtils.getSync(PLANNER_VIEW_MODE_KEY);
    return value === 'calendar' ? 'calendar' : 'grid';
  },

  /**
   * Generic get method for retrieving values from preferences
   */
  get: async (key: string): Promise<string | null> => {
    try {
      const { value } = await Preferences.get({ key });
      return value;
    } catch (error) {
      console.error(`Error retrieving preference ${key}:`, error);
      return null;
    }
  },

  /**
   * Generic set method for saving values to preferences
   */
  set: async (key: string, value: string): Promise<void> => {
    try {
      await Preferences.set({ key, value });
    } catch (error) {
      console.error(`Error saving preference ${key}:`, error);
    }
  },

  /**
   * Generic remove method for deleting a preference
   */
  remove: async (key: string): Promise<void> => {
    try {
      await Preferences.remove({ key });
    } catch (error) {
      console.error(`Error removing preference ${key}:`, error);
    }
  },

  /**
   * Get all preference keys
   */
  keys: async (): Promise<string[]> => {
    try {
      const { keys } = await Preferences.keys();
      return keys;
    } catch (error) {
      console.error('Error retrieving preference keys:', error);
      return [];
    }
  },

  /**
   * Saves visible column preferences
   */
  saveVisibleColumns: async (columnFields: string[]): Promise<void> => {
    try {
      await Preferences.set({
        key: PLANNER_COLUMNS_KEY,
        value: JSON.stringify(columnFields),
      });
    } catch (error) {
      console.error('Error saving column preferences:', error);
    }
  },

  /**
   * Retrieves visible column preferences
   * Returns null if no preferences are stored
   */
  getVisibleColumns: async (): Promise<string[] | null> => {
    try {
      const { value } = await Preferences.get({ key: PLANNER_COLUMNS_KEY });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving column preferences:', error);
      return null;
    }
  },

  /**
   * Saves header type preference
   */
  saveHeaderType: async (headerType: PlannerHeaderType): Promise<void> => {
    try {
      await Preferences.set({
        key: PLANNER_HEADER_TYPE_KEY,
        value: headerType.toString(),
      });
    } catch (error) {
      console.error('Error saving header type preference:', error);
    }
  },

  /**
   * Retrieves header type preference
   * Returns PlannerHeaderType.PayPeriod if no preference is stored
   */
  getHeaderType: async (): Promise<PlannerHeaderType | null> => {
    try {
      const { value } = await Preferences.get({ key: PLANNER_HEADER_TYPE_KEY });
      return value ? parseInt(value, 10) : null;
    } catch (error) {
      console.error('Error retrieving header type preference:', error);
      return null;
    }
  },

  /**
   * Saves forecast years preference
   */
  saveForecastYears: async (years: number): Promise<void> => {
    try {
      await Preferences.set({
        key: PLANNER_FORECAST_MONTHS_KEY,
        value: years.toString(),
      });
    } catch (error) {
      console.error('Error saving forecast years preference:', error);
    }
  },

  /**
   * Retrieves forecast years preference
   * Returns 1 (year) if no preference is stored
   * Valid values are 1-5 (matching FORECAST_OPTIONS)
   */
  getForecastYears: async (): Promise<number> => {
    try {
      const { value } = await Preferences.get({
        key: PLANNER_FORECAST_MONTHS_KEY,
      });
      if (!value) return 1;
      const parsed = parseInt(value, 10);
      if (isNaN(parsed)) return 1;
      // Migrate old month values to years (12 -> 1, 24 -> 2, etc.)
      let years = parsed;
      if (parsed >= 12) {
        years = Math.round(parsed / 12);
      }
      // Clamp to valid range (1-5)
      return Math.max(1, Math.min(5, years));
    } catch (error) {
      console.error('Error retrieving forecast years preference:', error);
      return 1;
    }
  },

  /**
   * Saves charts period type preference
   */
  saveChartsPeriodType: async (periodType: string): Promise<void> => {
    try {
      await Preferences.set({
        key: CHARTS_PERIOD_TYPE_KEY,
        value: periodType,
      });
    } catch (error) {
      console.error('Error saving charts period type preference:', error);
    }
  },

  /**
   * Retrieves charts period type preference
   * Returns null if no preference is stored
   */
  getChartsPeriodType: async (): Promise<string | null> => {
    try {
      const { value } = await Preferences.get({ key: CHARTS_PERIOD_TYPE_KEY });
      return value;
    } catch (error) {
      console.error('Error retrieving charts period type preference:', error);
      return null;
    }
  },

  saveSelectedChart: async (chartId: string): Promise<void> => {
    try {
      await Preferences.set({ key: SELECTED_CHART_KEY, value: chartId });
    } catch (error) {
      console.error('Error saving selected chart preference:', error);
    }
  },

  getSelectedChart: async (): Promise<string | null> => {
    try {
      const { value } = await Preferences.get({ key: SELECTED_CHART_KEY });
      return value;
    } catch (error) {
      console.error('Error retrieving selected chart preference:', error);
      return null;
    }
  },

  /**
   * Saves column state preferences for a specific grid
   * @param columnOrder Array of column IDs in order
   * @param gridId Optional grid identifier (defaults to 'planner' for backwards compatibility)
   */
  saveColumnState: async (
    columnOrder: string[],
    gridId: string = 'planner',
  ): Promise<void> => {
    try {
      const key = `${gridId}-column-state`;
      await Preferences.set({
        key,
        value: JSON.stringify(columnOrder),
      });
    } catch (error) {
      console.error('Error saving column state:', error);
    }
  },

  /**
   * Retrieves column state preferences for a specific grid
   * Returns null if no preferences are stored
   * @param gridId Optional grid identifier (defaults to 'planner' for backwards compatibility)
   */
  getColumnState: async (
    gridId: string = 'planner',
  ): Promise<string[] | null> => {
    try {
      const key = `${gridId}-column-state`;
      const { value } = await Preferences.get({ key });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving column state:', error);
      return null;
    }
  },

  /**
   * Saves column widths for a specific grid
   * @param columnState Array of column state objects with width info
   * @param gridId Optional grid identifier (defaults to 'planner' for backwards compatibility)
   */
  saveColumnWidths: async (
    columnState: any[],
    gridId: string = 'planner',
  ): Promise<void> => {
    try {
      const widthsMap: Record<string, number> = {};
      columnState.forEach((col) => {
        if (col.width) {
          widthsMap[col.colId] = col.width;
        }
      });
      const key = `${gridId}-column-widths`;
      await Preferences.set({
        key,
        value: JSON.stringify(widthsMap),
      });
    } catch (error) {
      console.error('Error saving column widths:', error);
    }
  },

  /**
   * Retrieves column widths for a specific grid
   * Returns null if no widths are stored
   * @param gridId Optional grid identifier (defaults to 'planner' for backwards compatibility)
   */
  getColumnWidths: async (
    gridId: string = 'planner',
  ): Promise<Record<string, number> | null> => {
    try {
      const key = `${gridId}-column-widths`;
      const { value } = await Preferences.get({ key });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving column widths:', error);
      return null;
    }
  },

  /**
   * Saves Sankey chart settings
   */
  saveSankeySettings: async (settings: {
    displayLevels: Record<string, boolean>;
    showInnerLabels?: boolean;
    showAmountsInDiagram: boolean;
    showPercentagesInDiagram?: boolean;
    percentDecimals?: number;
    hiddenAccounts?: string[];
    columnSpacing?: number;
    nodeWidth?: number;
    nodePadding?: number;
    showIndividualIncomeEvents?: boolean;
    includeIncomeEventName?: boolean;
    showIndividualExpenseEvents?: boolean;
    includeExpenseEventName?: boolean;
  }): Promise<void> => {
    try {
      await Preferences.set({
        key: SANKEY_SETTINGS_KEY,
        value: JSON.stringify(settings),
      });
    } catch (error) {
      console.error('Error saving Sankey settings:', error);
    }
  },

  /**
   * Retrieves Sankey chart settings
   */
  getSankeySettings: async (): Promise<{
    displayLevels: Record<string, boolean>;
    showInnerLabels?: boolean;
    showAmountsInDiagram: boolean;
    showPercentagesInDiagram?: boolean;
    percentDecimals?: number;
    hiddenAccounts?: string[];
    columnSpacing?: number;
    nodeWidth?: number;
    nodePadding?: number;
    showIndividualIncomeEvents?: boolean;
    includeIncomeEventName?: boolean;
    showIndividualExpenseEvents?: boolean;
    includeExpenseEventName?: boolean;
  } | null> => {
    try {
      const { value } = await Preferences.get({ key: SANKEY_SETTINGS_KEY });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving Sankey settings:', error);
      return null;
    }
  },

  /**
   * Saves Sunburst chart settings
   */
  saveSunburstSettings: async (settings: {
    showIndividualEvents?: boolean;
    includeEventName?: boolean;
    hiddenAccountIds?: string[];
    displayLevels?: {
      accounts?: boolean;
      categories?: boolean;
      subcategories?: boolean;
      items?: boolean;
    };
  }): Promise<void> => {
    try {
      await Preferences.set({
        key: SUNBURST_SETTINGS_KEY,
        value: JSON.stringify(settings),
      });
    } catch (error) {
      console.error('Error saving Sunburst settings:', error);
    }
  },

  /**
   * Retrieves Sunburst chart settings
   */
  getSunburstSettings: async (): Promise<{
    showIndividualEvents?: boolean;
    includeEventName?: boolean;
    hiddenAccountIds?: string[];
    displayLevels?: {
      accounts?: boolean;
      categories?: boolean;
      subcategories?: boolean;
      items?: boolean;
    };
  } | null> => {
    try {
      const { value } = await Preferences.get({ key: SUNBURST_SETTINGS_KEY });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving Sunburst settings:', error);
      return null;
    }
  },

  /**
   * Saves AI image generation quality preference
   */
  saveImagenQuality: async (quality: ImagenQuality): Promise<void> => {
    try {
      await Preferences.set({
        key: IMAGEN_QUALITY_KEY,
        value: quality,
      });
    } catch (error) {
      console.error('Error saving imagen quality preference:', error);
    }
  },

  /**
   * Retrieves AI image generation quality preference
   * Returns 'standard' as default if no preference is stored
   */
  getImagenQuality: async (): Promise<ImagenQuality> => {
    try {
      const { value } = await Preferences.get({ key: IMAGEN_QUALITY_KEY });
      if (value && ['fast', 'standard', 'high'].includes(value)) {
        return value as ImagenQuality;
      }
      return 'fast';
    } catch (error) {
      console.error('Error retrieving imagen quality preference:', error);
      return 'fast';
    }
  },

  /**
   * Saves Account Balance chart settings
   */
  saveAccountBalanceSettings: async (settings: {
    hiddenAccountIds: string[];
  }): Promise<void> => {
    try {
      await Preferences.set({
        key: ACCOUNT_BALANCE_SETTINGS_KEY,
        value: JSON.stringify(settings),
      });
    } catch (error) {
      console.error('Error saving Account Balance settings:', error);
    }
  },

  /**
   * Retrieves Account Balance chart settings
   */
  getAccountBalanceSettings: async (): Promise<{
    hiddenAccountIds: string[];
  } | null> => {
    try {
      const { value } = await Preferences.get({
        key: ACCOUNT_BALANCE_SETTINGS_KEY,
      });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving Account Balance settings:', error);
      return null;
    }
  },

  /**
   * Saves Cash Flow Bar chart settings
   */
  saveCashFlowBarSettings: async (settings: {
    hiddenAccountIds?: string[];
    showTrendLine?: boolean;
    normalizeBarHeights?: boolean;
  }): Promise<void> => {
    try {
      await Preferences.set({
        key: CASH_FLOW_BAR_SETTINGS_KEY,
        value: JSON.stringify(settings),
      });
    } catch (error) {
      console.error('Error saving Cash Flow Bar settings:', error);
    }
  },

  /**
   * Retrieves Cash Flow Bar chart settings
   */
  getCashFlowBarSettings: async (): Promise<{
    hiddenAccountIds?: string[];
    showTrendLine?: boolean;
    normalizeBarHeights?: boolean;
  } | null> => {
    try {
      const { value } = await Preferences.get({
        key: CASH_FLOW_BAR_SETTINGS_KEY,
      });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving Cash Flow Bar settings:', error);
      return null;
    }
  },

  /**
   * Saves receipt Spending report settings
   */
  saveReceiptSpendingSettings: async (settings: {
    groupBy?: 'departments' | 'stores';
  }): Promise<void> => {
    try {
      await Preferences.set({
        key: RECEIPT_SPENDING_SETTINGS_KEY,
        value: JSON.stringify(settings),
      });
    } catch (error) {
      console.error('Error saving receipt Spending settings:', error);
    }
  },

  /**
   * Retrieves receipt Spending report settings
   */
  getReceiptSpendingSettings: async (): Promise<{
    groupBy?: 'departments' | 'stores';
  } | null> => {
    try {
      const { value } = await Preferences.get({
        key: RECEIPT_SPENDING_SETTINGS_KEY,
      });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving receipt Spending settings:', error);
      return null;
    }
  },

  /**
   * Saves receipt Price History report settings
   */
  saveReceiptPricesSettings: async (settings: {
    labelBy?: 'receipt' | 'product';
  }): Promise<void> => {
    try {
      await Preferences.set({
        key: RECEIPT_PRICES_SETTINGS_KEY,
        value: JSON.stringify(settings),
      });
    } catch (error) {
      console.error('Error saving receipt Price History settings:', error);
    }
  },

  /**
   * Retrieves receipt Price History report settings
   */
  getReceiptPricesSettings: async (): Promise<{
    labelBy?: 'receipt' | 'product';
  } | null> => {
    try {
      const { value } = await Preferences.get({
        key: RECEIPT_PRICES_SETTINGS_KEY,
      });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving receipt Price History settings:', error);
      return null;
    }
  },

  /**
   * Saves Unresolved expenses chart settings
   */
  saveUnpaidExpensesSettings: async (settings: {
    hiddenAccountIds?: string[];
    showDateRangeExpenses?: boolean;
    normalizeBarHeights?: boolean;
  }): Promise<void> => {
    try {
      await Preferences.set({
        key: UNPAID_EXPENSES_SETTINGS_KEY,
        value: JSON.stringify(settings),
      });
    } catch (error) {
      console.error('Error saving Unresolved expenses settings:', error);
    }
  },

  /**
   * Retrieves Unresolved expenses chart settings
   */
  getUnpaidExpensesSettings: async (): Promise<{
    hiddenAccountIds?: string[];
    showDateRangeExpenses?: boolean;
    normalizeBarHeights?: boolean;
  } | null> => {
    try {
      const { value } = await Preferences.get({
        key: UNPAID_EXPENSES_SETTINGS_KEY,
      });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving Unresolved expenses settings:', error);
      return null;
    }
  },

  /**
   * Saves cached theme data for instant loading on app start
   * This caches the theme ID and full ThemeData so it can be applied before async loads complete
   */
  saveCachedTheme: async (
    themeId: string | null,
    themeData: unknown,
  ): Promise<void> => {
    try {
      if (!themeId || !themeData) {
        await Preferences.remove({ key: CACHED_THEME_KEY });
        return;
      }
      await Preferences.set({
        key: CACHED_THEME_KEY,
        value: JSON.stringify({ themeId, themeData }),
      });
    } catch (error) {
      console.error('Error saving cached theme:', error);
    }
  },

  /**
   * Retrieves cached theme data for instant loading
   * Returns null if no cached theme exists
   */
  getCachedTheme: async (): Promise<{
    themeId: string;
    themeData: unknown;
  } | null> => {
    try {
      const { value } = await Preferences.get({ key: CACHED_THEME_KEY });
      return value ? JSON.parse(value) : null;
    } catch (error) {
      console.error('Error retrieving cached theme:', error);
      return null;
    }
  },

  /**
   * Clears the cached theme (call when user logs out or switches to default theme)
   */
  clearCachedTheme: async (): Promise<void> => {
    try {
      await Preferences.remove({ key: CACHED_THEME_KEY });
    } catch (error) {
      console.error('Error clearing cached theme:', error);
    }
  },

  /**
   * Saves budget click destination preference
   * @param destination - Where to navigate when clicking a budget: 'planner', 'calendar', or 'chart:{chartId}'
   */
  saveBudgetClickDestination: async (destination: string): Promise<void> => {
    try {
      await Preferences.set({
        key: BUDGET_CLICK_DESTINATION_KEY,
        value: destination,
      });
    } catch (error) {
      console.error('Error saving budget click destination:', error);
    }
  },

  /**
   * Retrieves budget click destination preference
   * Returns 'planner' as default if no preference is stored
   */
  getBudgetClickDestination: async (): Promise<string> => {
    try {
      const { value } = await Preferences.get({
        key: BUDGET_CLICK_DESTINATION_KEY,
      });
      return value || 'planner';
    } catch (error) {
      console.error('Error retrieving budget click destination:', error);
      return 'planner';
    }
  },

  /**
   * Clears all local storage (Capacitor Preferences, localStorage, sessionStorage)
   * Use this as a "clear cache" operation to reset the app to a fresh state
   */
  clearAll: async (): Promise<void> => {
    try {
      // Clear all Capacitor Preferences
      await Preferences.clear();

      // Clear localStorage
      if (typeof localStorage !== 'undefined') {
        localStorage.clear();
      }

      // Clear sessionStorage
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.clear();
      }
    } catch (error) {
      console.error('Error clearing all local storage:', error);
      throw error;
    }
  },
};
