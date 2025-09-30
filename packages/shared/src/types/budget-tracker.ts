/**
 * Shared Budget Tracker Types
 * These types are used by both the frontend (mobile app) and backend (API)
 */

// Both frontend and backend use Date objects
// DateUtils.toDateAtNoonUTC() ensures timezone-safe date operations

// Constants
export const INCOME_CATEGORY = 'I';
export const EXPENSE_CATEGORY = 'E';

// Time Constants
export const DAYS_IN_WEEK = 7;

// Transaction Tracking Limits (for Firestore document size constraints)
export const TRANSACTION_LIMITS = {
  MAX_TRANSACTIONS_PER_EVENT: 500, // Maximum number of transactions in txs array
  MAX_DESCRIPTION_LENGTH: 200, // Maximum characters in transaction description
} as const;

export interface User {
  id: string; // firestore document id
  eml?: string; // email address
  nm?: string; // display name
  prv?: string; // firebase auth provider
  loc?: string; // user's selected locale (en-US by default)
  in?: Date; // last login date/time
  up?: Date; // sign up date/time
  x?: boolean; // indicates soft delete
  ddt?: Date; // Deletion date (for soft deletes)
  emlPref?: {
    optOut?: boolean; // opt out of all emails
    svcUpdates?: boolean; // opt out of service updates
    features?: boolean; // opt out of feature announcements
  }; // email preferences
  subscription?: {
    status: 'free' | 'premium';
    source?: 'stripe' | 'google_play' | 'app_store';
    expiresAt?: Date;
    stripeCustomerId?: string;
    stripeSubscriptionId?: string;
  };
  aiPreferences?: {
    aiEnabled?: boolean;
    provider: 'openai' | 'gemini';
    reasoningLevel: 'minimal' | 'low' | 'medium' | 'high';
  };
}

export enum ItemEventStatus {
  Scheduled = 'S',
  Paid = 'P',
  Resolved = 'R',
  Deleted = 'D',
}

export const formatItemEventStatus = (status: ItemEventStatus): string => {
  switch (status) {
    case 'S':
      return 'Scheduled';
    case 'P':
      return 'Paid';
    case 'R':
      return 'Resolved';
    case 'D':
      return 'Deleted';
    default:
      return status;
  }
};

export enum PlannerHeaderType {
  None = 0,
  Month = 1,
  Week = 2,
  PayPeriod = 3,
  Quarterly = 4,
  Yearly = 5,
}

export interface LocalSettings {
  offline: boolean;
}

export interface Settings {
  /** same as the user id */
  /** must be nullable so we can path updates, but saveSettings ensures an id is assigned */
  id?: string;
  /** last selected budget id */
  bgt?: string;
  /** planner tab - header type */
  plnHd?: PlannerHeaderType;
}

export interface Budget {
  id: string;
  usr: string;
  nm: string;
  cur: string;
  sort: number;
  //soft deleted if true
  x?: boolean;
  //date it was soft deleted
  ddt?: string;
  // AI-generated budget indicator (exists for both copy prompt and integrated AI)
  ai?: boolean;
  // Integrated AI indicator (only exists for integrated AI, not copy prompt)
  int?: boolean;
}

export interface CategoryTotal {
  category: string;
  total: number;
}

export enum DashboardScope {
  PayPeriod,
  Month,
  Week,
}

export interface DashboardRange {
  title: string;
  fromDate: Date;
  toDate: Date;
  isCurrent: boolean;
}

export interface DashboardData {
  //drop-down of each
  //week if scope = Week
  //month if scope == Month
  //etc.
  ranges: DashboardRange[];

  income: number;
  expenses: number;
  difference: number;

  totalBalance: number;
  remaining: number;

  categoryTotals: CategoryTotal[];

  itemEvents: ItemEvent[];
}

export interface Account {
  // The account icd (firestore uid)
  id: string;
  // The budget id
  bgt: string;
  // Name
  nm: string;
  // Description
  des?: string;
  // Balance
  bal: number;
  // Foreground color of icon as hex
  clr?: string;
  // Background color of icon as hex
  bg?: string;
  // Icon name (from BudgetingIcons enum)
  icn?: string;
  // The sort order in the AccountsGrid.
  // For a new account, this is the highest sort order + 1.
  sort: number;
}

export interface Category {
  // The category id (firestore uid)
  id: string;
  // The budget id
  bgt: string;
  // "I" (income) or "E" (expense)
  typ: 'I' | 'E';
  // The display name of the category
  nm: string;
  // Optional description for the category
  des?: string;
  // The name of the icon from the BudgetingIcons enum
  icn?: string;
  // The HTML named color for the icon foreground color
  clr?: string;
  // The HTML named color for the icon background color
  bg?: string;
  // The sort order of the category
  // If it has a parent, the sort applies only withing the parent
  sort?: number;
  // The category id of the parent category or undefined it's a top level category
  par?: string;
  // If par is undefined, search other categories that reference this
  // category with the par property, then add them to this array.
  // This array is for runtime use only, it is not persisted to firestore.
  children?: Category[];
}

export interface Item {
  // The item id (firestore uid)
  id: string;
  // The budget id
  bgt: string;
  // The display name of the item
  nm: string;
  // Optional description for the item
  des?: string;
  // The account id
  act: string;
  // The category id
  cat: string;
  // Indicator that the income or expense item has auto-pay
  auto: boolean;
  // The sort order of the item
  sort: number;
  // Optional: How this item appears on bank statements (Premium feature)
  bnk?: string;
  // Optional: Track actual spending - allows AI to match transactions and track spending against budget
  trk?: boolean;

  // The positions of every item event that has been deleted.
  // Item events are calculated at runtime from schedules
  // so there is no item event id representing a persisted object.
  del?: number[];
  // The positions of every item event that has been resolved.
  // Item events are calculated at runtime from schedules
  // so there is no item event id representing a persisted object.
  res?: number[];

  // Transaction hashes for idempotent processing
  // Each hash represents a unique transaction that has been processed
  // Prevents duplicate processing when same file uploaded multiple times
  txHsh?: Array<{
    h: string; // SHA256 hash of transaction (date + description + amount)
    d: Date; // Date when transaction was processed (for lazy pruning)
  }>;

  // This object is for runtime use only, it is not persisted to firestore.
  sch: Schedule[]; //not for saving
  // This object is for runtime use only, it is not persisted to firestore.
  category: Category; //not for saving
  // This object is for runtime use only, it is not persisted to firestore.
  account: Account; //not for saving
}

/**
 * ItemTopic - Item type for Google Cloud Pub/Sub messages
 * Excludes runtime-only reference objects (category, account) that clients can hydrate from their own cache
 */
export type ItemTopic = Omit<Item, 'category' | 'account'>;

export interface Schedule {
  amt: number;
  /** Repeats */
  rep?: boolean;
  /** Weekly (false means monthly) */
  weekly?: boolean;
  /** The weekly or monthly interval when sch = M or W */
  evy?: number;
  /** The date of a one-time occurrence */
  on?: Date;
  /** Monthly On Dates ("monthly on the 1st and the 15th") */
  dts?: Array<number>;
  /** Start Date */
  beg?: Date;
  /** Has End */
  hasEnd?: boolean;
  /** End Date */
  end?: Date;
  /** Weekdays 1=Sunday (1, 2, ...) */
  dys?: Array<number>;

  /** For date controls - not for saving */
  onDate?: Date;
  begDate?: Date;
  endDate?: Date;
}

export interface ItemEventHeader {
  header: boolean;
  id: string;
  nm: string; // Header title (e.g., "Week of Jan 1")
  inc: number; // Income total
  exp: number; // Expenses total
  diff: number; // Difference between income and expenses
  payOn: Date; // exists only to support logic for reordering events
}

/** An item occurrence is calculated on the fly, not stored. */
export interface ItemEvent {
  header: boolean;
  id: string;
  index: number;
  // The event instance of an item's repeating schedule
  pos: number;
  nm: string;
  displayName: string;
  des?: string;
  // Sorts items on the same dueOn date
  sort: number;
  amt: number;
  // S=Scheduled; P=Paid; R=Resolved; D=Deleted
  sts: ItemEventStatus;
  stsFormatted?: string;
  dueOn: Date;
  // If there was a change to this event, this would be set with the change's payOn
  // otherwise, it is the same as dueOn
  payOn: Date;
  // The difference between dueOn and payOn in days
  adj: number;
  // Paid date
  pdOn?: Date;
  // Running total of balances per account
  totals: { nm: string; bal: number }[];
  // The item that the event was generated from.
  // Access the account and category through item.
  item: Item;
  // The item's schedule that the event generated from.
  schedule: Schedule;
  // The persistent change object for this generated event
  // which stores any attributes modified by the user that
  // override the default generated attributes.
  change?: ItemEventChange;
  // Period start and end dates for tracking items (trk=true)
  // These define the date range that transactions should fall within
  periodStart?: string; // ISO date string (YYYY-MM-DD)
  periodEnd?: string; // ISO date string (YYYY-MM-DD)
}

export type GridItemEvent = ItemEvent | ItemEventHeader;

/** Represents a change to an item event */
export interface ItemEventChange {
  id: string;
  budgetId: string;
  // Changes are unique by id and pos
  itemId: string;
  /** The event instance of an item's repeating schedule */
  pos: number;
  nm?: string;
  des?: string;
  cat?: string;
  act?: string; //ID of default account
  // Undefined unless a sort change is applied, then indicates
  // the sort order compared to other items with the same payOn date.
  sort?: number;
  /** Schedule properties */
  amt?: number;
  // Status (P=Paid, R=Resolved). If deleted the change will be lost,
  // and the pos added to the item's deleted array.
  sts?: ItemEventStatus;
  // Pay On Date - overrides the ItemEvent.dueOn date */
  payOn?: Date;
  // Paid Date
  pdOn?: Date;
  // Transactions array for tracking actual spending against budgeted amount
  txs?: Array<{
    id: string;
    amount: number;
    date: Date;
    description?: string;
  }>;
}

export interface HistoryItem {
  id: string;
  sts: ItemEventStatus;
  dt: Date;

  //item
  bgtId?: string;
  itmId: string;
  pos: number;
  due: Date;

  //item's or change's data
  nm: string;
  des?: string;
  amt: number; // Actual amount (from transactions for tracked items, or user-modified/original for non-tracked)
  pd?: Date;

  // Original budgeted amount (from schedule, stored for all items)
  bgtAmt?: number;

  //account
  actId?: string;
  actNm?: string;

  //category
  catId: string;
  catTyp: string;
  catNm: string;

  //an array of search terms
  fullTextIndex?: string[];

  // Entity hashes for undo validation (optional for backward compatibility)
  itmHash?: string; // Hash of item at resolution time
  actHash?: string; // Hash of account at resolution time
  catHash?: string; // Hash of category at resolution time

  // Stored change record for undo restoration (optional)
  chg?: ItemEventChange; // Change record if one existed at resolution time

  // Transaction hash if this resolution was from transaction matching
  // Used for audit trail and undo operations
  txHsh?: string;

  // these will be copied from the Category in the schedule
  clr?: string;
  bg?: string;
  icn?: string;
}

// Export types for AI Integration
export interface AISession {
  id: string;
  uid: string; // user id
  bid: string; // budget id
  provider: 'openai' | 'gemini';
  reasoningLevel: 'minimal' | 'low' | 'medium' | 'high';
  startedAt: Date;
  endedAt?: Date;
  messages: AIMessage[];
  totalCost: number;
  mode?: AISessionMode;
}

export interface AIMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: Date;
  cost?: number;
  metadata?: {
    model?: string;
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
    itemsMatched?: number; // For transaction matching
    itemsResolved?: number; // For bulk operations
  };
}

export enum AISessionMode {
  TransactionMatching = 'transaction_matching',
  BulkResolve = 'bulk_resolve',
  BudgetCreation = 'budget_creation',
  General = 'general',
}

// Export type for Transaction matching
export interface Transaction {
  hash: string;
  date: string;
  description: string;
  amount: number;
  type?: 'debit' | 'credit';
  balance?: number;
  raw?: string; // Original CSV/TSV line for debugging
}
