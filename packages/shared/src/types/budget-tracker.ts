/**
 * Shared Budget Tracker Types
 * These types are used by both the frontend (mobile app) and backend (API)
 *
 * IMPORTANT: Types are inferred from Zod schemas in packages/shared/src/schemas/budget-tracker/
 * This ensures a single source of truth and eliminates type duplication.
 */

// Both frontend and backend use Date objects
// DateUtils.toDateAtNoonUTC() ensures timezone-safe date operations

// Constants
export const INCOME_CATEGORY = 'I';
export const EXPENSE_CATEGORY = 'E';

// Time Constants
export const DAYS_IN_WEEK = 7;

// Import and re-export types from schemas
export type { User } from '../schemas/budget-tracker/user.schema';
export type { Budget } from '../schemas/budget-tracker/budget.schema';
export type { Account } from '../schemas/budget-tracker/account.schema';
export type { Category } from '../schemas/budget-tracker/category.schema';
export type { Schedule } from '../schemas/budget-tracker/schedule.schema';
export type { ItemEventChange } from '../schemas/budget-tracker/change.schema';
export type { HistoryItem } from '../schemas/budget-tracker/history.schema';
export type {
  ItemTopic,
  ItemPersisted,
} from '../schemas/budget-tracker/item.schema';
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
  ItemEventHeader,
  ItemEvent,
  GridItemEvent,
} from '../schemas/budget-tracker/item-event.schema';
export type {
  AISession,
  AIMessage,
  AISessionMode,
} from '../schemas/budget-tracker/ai.schema';
export type { Transaction } from '../schemas/budget-tracker/transaction.schema';
export { ItemEventStatusSchema } from '../schemas/budget-tracker/history.schema';
export type { ItemEventStatus as ItemEventStatusType } from '../schemas/budget-tracker/history.schema';

// Custom icon types and helpers
export type { CustomIcon } from '../schemas/budget-tracker/custom-icon.schema';
export {
  isCustomIconReference,
  extractCustomIconKey,
  createCustomIconReference,
} from '../schemas/budget-tracker/custom-icon.schema';

// Import these for use in the Item type below (runtime-only properties)
import type { ItemPersisted } from '../schemas/budget-tracker/item.schema';
import type { Category } from '../schemas/budget-tracker/category.schema';
import type { Account } from '../schemas/budget-tracker/account.schema';
import type { ItemEventStatus as SchemaItemEventStatus } from '../schemas/budget-tracker/history.schema';

/**
 * Item - Runtime type that extends the persisted schema with runtime-only properties
 * The schema (ItemPersisted) doesn't include category/account because they're not persisted
 * These are hydrated at runtime from separate collections
 */
export interface Item extends ItemPersisted {
  // This object is for runtime use only, it is not persisted to the database.
  category: Category; //not for saving
  // This object is for runtime use only, it is not persisted to the database.
  account: Account; //not for saving
}

// ItemEventStatus enum for easier usage
export enum ItemEventStatus {
  Scheduled = 'S',
  Paid = 'P',
  Resolved = 'R',
  Deleted = 'D',
}

export const formatItemEventStatus = (
  status: ItemEventStatus | SchemaItemEventStatus,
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
