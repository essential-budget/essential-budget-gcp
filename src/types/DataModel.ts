import {
  User,
  Budget,
  Account,
  Category,
  Item,
  ItemEventChange,
  DashboardData,
  ItemEvent,
  HistoryItem,
  DashboardRange,
  DashboardScope,
} from './BudgetsModel';

export interface DataModel {
  showBusy?: boolean;
  user?: User;
  budgets?: Budget[];
  selectedBudget?: Budget;

  dashboardData?: DashboardData;
  selectedDashboardScope?: DashboardScope;
  dashboardRanges?: DashboardRange[];
  selectedDashboardRange?: DashboardRange;

  accounts?: Account[];
  selectedAccount?: Account;
  categories?: Category[];
  selectedCategory?: Category;
  selectedCategoryIndex?: number;
  items?: Item[];
  selectedItem?: Item;
  itemEvents?: ItemEvent[];
  selectedItemEvent?: ItemEvent;
  changes?: ItemEventChange[];
  historyItems?: HistoryItem[];
  selectedHistoryItem?: HistoryItem;
}
