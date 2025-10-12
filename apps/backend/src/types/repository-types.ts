/**
 * Type definitions for repository operations.
 * These types provide strong typing for all database operations.
 */

// These types are defined in frontend-types but not used directly in this file
// They are referenced for documentation purposes only

// View result types (what comes back from database views)
export interface UserViewResult {
  id: string;
  eml: string;
  nm: string | null;
  prv: string | null;
  loc: string;
  in: Date | null;
  up: Date;
  x: boolean;
  ddt: Date | null;
  emlPref: {
    optOut: boolean;
    svcUpdates: boolean;
    features: boolean;
  } | null;
  aiPreferences: {
    aiEnabled: boolean;
    provider: string;
    reasoningLevel: string;
  } | null;
  subscription: {
    status: string;
    source: string | null;
    expiresAt: Date | null;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
  } | null;
}

export interface SettingsViewResult {
  id: string;
  bgt: string | null;
  plnHd: number;
}

export interface BudgetViewResult {
  id: string;
  usr: string;
  nm: string;
  cur: string;
  sort: number;
  x: boolean | null;
  ddt: string | null;
  ai: boolean | null;
  int: boolean | null;
}

export interface BudgetCompleteViewResult extends BudgetViewResult {
  accounts: AccountViewResult[] | null;
  categories: CategoryViewResult[] | null;
  items_count: number;
}

export interface AccountViewResult {
  id: string;
  bgt: string;
  nm: string;
  des: string | null;
  bal: number;
  clr: string | null;
  bg: string | null;
  icn: string | null;
  sort: number;
}

export interface CategoryViewResult {
  id: string;
  bgt: string;
  typ: 'I' | 'E';
  nm: string;
  des: string | null;
  icn: string | null;
  clr: string | null;
  bg: string | null;
  sort: number | null;
  par: string | null;
}

export interface ItemViewResult {
  id: string;
  bgt: string;
  nm: string;
  des: string | null;
  act: string;
  cat: string;
  auto: boolean;
  sort: number;
  bnk: string | null;
  trk: boolean | null;
  del: number[] | null;
  res: number[] | null;
  txHsh: Array<{
    h: string;
    d: Date;
  }> | null;
  sch: Array<{
    amt: number;
    rep: boolean | null;
    weekly: boolean | null;
    evy: number | null;
    on: Date | null;
    dts: number[] | null;
    beg: Date | null;
    hasEnd: boolean | null;
    end: Date | null;
    dys: number[] | null;
  }> | null;
}

export interface DashboardSummaryViewResult {
  budget_id: string;
  user_id: string;
  monthly_income: number;
  monthly_expenses: number;
  total_balance: number;
}

export interface UserAccessibleBudgetViewResult extends BudgetViewResult {
  viewer_user_id: string;
  access_type: 'owner' | 'shared';
  permission: 'view' | 'edit' | 'owner';
}

// Procedure parameter types
export interface CreateUserParams {
  p_firebase_uid: string;
  p_email: string;
  p_display_name: string | null;
  p_provider: string | null;
  p_locale: string;
  p_timezone: string | null;
  p_photo_url: string | null;
  p_email_preferences: string | null; // JSON string
  p_ai_preferences: string | null; // JSON string
}

export interface UpdateUserParams {
  p_user_id: string;
  p_display_name?: string | null;
  p_locale?: string | null;
  p_timezone?: string | null;
  p_email_preferences?: string | null; // JSON string
  p_ai_preferences?: string | null; // JSON string
  p_settings?: string | null; // JSON string
}

export interface CreateBudgetParams {
  p_user_id: string;
  p_name: string;
  p_currency: string;
  p_is_ai_generated: boolean;
  p_is_integrated_ai: boolean;
}

export interface UpdateBudgetParams {
  p_user_id: string;
  p_budget_id: string;
  p_name?: string | null;
  p_currency?: string | null;
}

export interface DeleteBudgetParams {
  p_user_id: string;
  p_budget_id: string;
}

export interface ReorderBudgetsParams {
  p_user_id: string;
  p_budget_ids: string[];
}

export interface ShareBudgetParams {
  p_user_id: string;
  p_budget_id: string;
  p_share_with_email: string;
  p_permission: 'view' | 'edit' | 'owner';
  p_expires_in_days?: number | null;
}

export interface AcceptShareParams {
  p_user_id: string;
  p_share_id: string;
}

// Procedure result types
export interface CreateUserResult {
  p_user_id: string;
}

export interface CreateBudgetResult {
  p_budget_id: string;
}

export interface ShareBudgetResult {
  p_share_id: string;
}

// Input DTOs for create/update operations
export interface CreateBudgetDto {
  name: string;
  currency?: string | null;
  description?: string | null;
  amount?: number | null;
  period?: 'monthly' | 'weekly' | 'yearly' | null;
  start_date?: Date | null;
  end_date?: Date | null;
  color?: string | null;
  icon?: string | null;
  is_active?: boolean | null;
  metadata?: Record<string, unknown> | null;
  // Frontend field mappings
  nm?: string;
  cur?: string;
  ai?: boolean;
  int?: boolean;
}

export interface UpdateBudgetDto {
  name?: string | null;
  description?: string | null;
  amount?: number | null;
  currency?: string | null;
  period?: 'monthly' | 'weekly' | 'yearly' | null;
  start_date?: Date | null;
  end_date?: Date | null;
  color?: string | null;
  icon?: string | null;
  is_active?: boolean | null;
  metadata?: Record<string, unknown> | null;
  // Frontend field mappings
  nm?: string;
  cur?: string;
}

// Repository method parameter types
export interface QueryConditions {
  [key: string]: string | number | boolean | Date | null | undefined;
}

// Event emission types
export interface BudgetShareEvent {
  budgetId: string;
  shareWithEmail: string;
  permission: 'view' | 'edit' | 'owner';
  shareId: string;
}

// Type guards
export function isUserViewResult(value: unknown): value is UserViewResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'eml' in value
  );
}

export function isBudgetViewResult(value: unknown): value is BudgetViewResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'usr' in value &&
    'nm' in value
  );
}

export function isSettingsViewResult(value: unknown): value is SettingsViewResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    'plnHd' in value
  );
}