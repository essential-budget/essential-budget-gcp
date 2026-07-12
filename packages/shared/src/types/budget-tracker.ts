/**
 * Shared Budget Tracker Types
 * These types are used by both the frontend (mobile app) and backend (API)
 *
 * IMPORTANT: Types are inferred from Zod schemas in packages/shared/src/schemas/budget-tracker/
 * This ensures a single source of truth and eliminates type duplication.
 *
 * A Flow is the budget parent object: the named income, expense, or transfer
 * definition that owns one or more schedules. Schedules generate Flow Events;
 * Flow Events may own Transactions. (Item -> Flow rename completed; the
 * deprecated Item-named aliases were removed in slice 7.1.)
 */

// Both frontend and backend use Date objects
// DateUtils.toDateAtNoonUTC() ensures timezone-safe date operations

// Constants
export const INCOME_CATEGORY = 'I';
export const TRANSFER_CATEGORY = 'T';
export const EXPENSE_CATEGORY = 'E';

// Time Constants
export const DAYS_IN_WEEK = 7;

// Import and re-export types from schemas
export type { User } from '../schemas/budget-tracker/user.schema';
export type { Budget } from '../schemas/budget-tracker/budget.schema';
export type {
  Account,
  AccountType,
} from '../schemas/budget-tracker/account.schema';
export type { Category } from '../schemas/budget-tracker/category.schema';
export type {
  Schedule,
  // A Flow's schedule; same type, Flow-qualified name.
  Schedule as FlowSchedule,
} from '../schemas/budget-tracker/schedule.schema';
export type { FlowEventChange } from '../schemas/budget-tracker/change.schema';
export type { HistoryItem } from '../schemas/budget-tracker/history.schema';
export type {
  FlowTopic,
  FlowPersisted,
} from '../schemas/budget-tracker/flow.schema';
export type {
  LocalSettings,
  Settings,
} from '../schemas/budget-tracker/settings.schema';
export type {
  CategoryTotal,
  DashboardRange,
  DashboardData,
} from '../schemas/budget-tracker/dashboard.schema';
export type {
  FlowEventHeader,
  FlowEvent,
  GridFlowEvent,
} from '../schemas/budget-tracker/flow-event.schema';
export type {
  AISession,
  AIMessage,
  AISessionMode,
} from '../schemas/budget-tracker/ai.schema';
export type { Transaction } from '../schemas/budget-tracker/transaction.schema';
export { FlowEventStatusSchema } from '../schemas/budget-tracker/history.schema';
export type { FlowEventStatusType } from '../schemas/budget-tracker/history.schema';

// Import these for use in the Flow type below (runtime-only properties)
import type { FlowPersisted } from '../schemas/budget-tracker/flow.schema';
import type { Category } from '../schemas/budget-tracker/category.schema';
import type { Account } from '../schemas/budget-tracker/account.schema';
import type { FlowEventStatusType as SchemaFlowEventStatus } from '../schemas/budget-tracker/history.schema';

/**
 * Flow - Runtime type that extends the persisted schema with runtime-only properties
 * The schema (FlowPersisted) doesn't include category/account because they're not persisted
 * These are hydrated at runtime from separate collections
 */
export interface Flow extends FlowPersisted {
  // This object is for runtime use only, it is not persisted to the database.
  category: Category; //not for saving
  // This object is for runtime use only, it is not persisted to the database.
  account: Account; //not for saving
}

/**
 * FlowEventStatus RUNTIME enum for easier usage (the schema union type is
 * exported separately as FlowEventStatusType, mirroring the long-standing
 * enum/union disambiguation).
 */
export enum FlowEventStatus {
  Scheduled = 'S',
  Paid = 'P',
  Resolved = 'R',
  Deleted = 'D',
}

export const formatFlowEventStatus = (
  status: FlowEventStatus | SchemaFlowEventStatus,
): string => {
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

// PlannerHeaderType enum
export enum PlannerHeaderType {
  None = 0,
  Month = 1,
  Week = 2,
  PayPeriod = 3,
  Quarterly = 4,
  Yearly = 5,
}

// DashboardScope enum
export enum DashboardScope {
  PayPeriod,
  Month,
  Week,
}
