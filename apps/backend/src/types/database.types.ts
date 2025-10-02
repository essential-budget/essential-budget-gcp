/**
 * Database Row Types
 *
 * These types represent the exact structure of database rows as returned by PostgreSQL.
 * All repositories should import and use these types instead of defining inline types.
 *
 * IMPORTANT: These types use snake_case to match PostgreSQL column names exactly.
 * Do NOT use these types for frontend data - use the frontend types from @my-eb-app/shared.
 */

// ============================================================================
// CORE TABLES
// ============================================================================

export interface UserRow {
  id: string;
  firebase_uid: string;
  email: string;
  display_name: string | null;
  provider: string | null;
  locale: string | null;
  photo_url: string | null;
  last_login: Date | null;
  is_deleted: boolean;
  deleted_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface EmailPreferencesRow {
  user_id: string;
  opt_out_all: boolean;
  opt_out_service_updates: boolean;
  opt_out_features: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface AiPreferencesRow {
  user_id: string;
  ai_enabled: boolean;
  provider: 'openai' | 'gemini' | null;
  reasoning_level: 'minimal' | 'low' | 'medium' | 'high' | null;
  created_at: Date;
  updated_at: Date;
}

export interface UserSettingsRow {
  user_id: string;
  last_selected_budget_id: string | null;
  planner_header_type: number;
  created_at: Date;
  updated_at: Date;
}

export interface SubscriptionRow {
  id: string;
  user_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  status: 'free' | 'premium' | 'trial' | 'active' | 'canceled' | 'past_due' | 'paused';
  tier: 'free' | 'basic' | 'premium' | 'enterprise';
  source: 'stripe' | 'google_play' | 'app_store' | null;
  current_period_start: Date | null;
  current_period_end: Date | null;
  expires_at: Date | null;
  cancel_at: Date | null;
  canceled_at: Date | null;
  trial_start: Date | null;
  trial_end: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface BudgetRow {
  id: string;
  user_id: string;
  name: string;
  currency: string;
  sort_order: number;
  is_deleted: boolean;
  deleted_at: Date | null;
  is_ai_generated: boolean;
  is_integrated_ai: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface AccountRow {
  id: string;
  budget_id: string;
  name: string;
  description: string | null;
  balance: number; // Integer in minor units (cents)
  foreground_color: string | null;
  background_color: string | null;
  icon_name: string | null;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}

export interface CategoryRow {
  id: string;
  budget_id: string;
  parent_id: string | null;
  type: 'I' | 'E'; // Income or Expense
  name: string;
  description: string | null;
  icon_name: string | null;
  foreground_color: string | null;
  background_color: string | null;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}

export interface ItemRow {
  id: string;
  budget_id: string;
  account_id: string;
  category_id: string;
  name: string;
  description: string | null;
  bank_description: string | null;
  track_actuals: boolean;
  auto_pay: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
}

export interface ItemDeletedPositionRow {
  item_id: string;
  position: number;
  deleted_at: Date;
}

export interface ItemResolvedPositionRow {
  item_id: string;
  position: number;
  resolved_at: Date;
}

export interface ScheduleRow {
  id: string;
  item_id: string;
  amount: number; // Integer in minor units (cents)
  is_repeating: boolean;
  is_weekly: boolean;
  interval_every: number | null;
  one_time_date: Date | null;
  start_date: Date | null;
  has_end: boolean;
  end_date: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface ScheduleMonthlyDateRow {
  schedule_id: string;
  day_of_month: number; // 1-32 (32 = last day)
}

export interface ScheduleWeekdayRow {
  schedule_id: string;
  day_of_week: number; // 1-7 (1=Sunday)
}

export interface ItemEventChangeRow {
  id: string;
  budget_id: string;
  item_id: string;
  position: number;
  name: string | null;
  description: string | null;
  category_id: string | null;
  account_id: string | null;
  sort_order: number | null;
  amount: number | null; // Integer in minor units (cents)
  status: 'S' | 'P' | 'R' | 'D' | null; // Scheduled/Paid/Resolved/Deleted
  pay_on_date: Date | null;
  paid_date: Date | null;
  is_in_history: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface TransactionRow {
  id: string;
  item_event_change_id: string;
  amount: number; // Integer in minor units (cents)
  date: Date;
  description: string | null;
  created_at: Date;
}

export interface TransactionHashRow {
  id: string;
  item_id: string;
  hash: string; // SHA256
  processed_date: Date;
  created_at: Date;
}

export interface BudgetShareRow {
  id: string;
  budget_id: string;
  shared_by_user_id: string;
  shared_with_email: string;
  shared_with_user_id: string | null;
  permission: 'view' | 'edit' | 'admin';
  accepted_at: Date | null;
  expires_at: Date | null;
  created_at: Date;
}

// ============================================================================
// HISTORY TABLES
// ============================================================================

export interface HistoryRow {
  id: string;
  budget_id: string;
  item_id: string;
  position: number;
  action: 'resolve' | 'delete';
  original_name: string | null;
  original_description: string | null;
  original_account_id: string | null;
  original_category_id: string | null;
  original_amount: number | null; // Integer in minor units (cents)
  original_pay_on_date: Date | null;
  created_at: Date;
}

// ============================================================================
// AI TABLES
// ============================================================================

export interface AiSessionRow {
  id: string;
  user_id: string;
  status: 'active' | 'completed' | 'expired';
  tokens_used: number;
  reasoning_level: string | null;
  provider: string | null;
  model: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface AiMessageRow {
  id: string;
  session_id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  tokens: number | null;
  sequence_number: number;
  created_at: Date;
}

export interface AiUsageRow {
  id: string;
  user_id: string;
  endpoint: string;
  model: string;
  reasoning_level: 'minimal' | 'low' | 'medium' | 'high' | null;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cost_usd: number;
  session_id: string | null;
  created_at: Date;
}

// ============================================================================
// ADMIN TABLES
// ============================================================================

export interface UserFeedbackRow {
  id: string;
  user_id: string | null;
  category: string;
  rating: number | null;
  feedback_text: string | null;
  page_url: string | null;
  user_agent: string | null;
  created_at: Date;
}

export interface AuditLogRow {
  id: string;
  user_id: string | null;
  action: string;
  resource: string;
  resource_id: string | null;
  details: string | null;
  created_at: Date;
}

// ============================================================================
// RECEIPTS & GROCERY TRACKING (Future)
// ============================================================================

export interface ReceiptRow {
  id: string;
  user_id: string;
  storage_path: string;
  file_size: number;
  mime_type: string;
  ocr_text: string | null;
  merchant_name: string | null;
  purchase_date: Date | null;
  total_amount: number | null; // Integer in minor units (cents)
  currency: string | null;
  item_count: number | null;
  processing_status: 'pending' | 'processing' | 'completed' | 'failed';
  created_at: Date;
  updated_at: Date;
}

export interface ReceiptItemRow {
  id: string;
  receipt_id: string;
  line_number: number;
  item_name: string;
  quantity: number | null;
  unit_price: number | null; // Integer in minor units (cents)
  total_price: number; // Integer in minor units (cents)
  category: string | null;
  created_at: Date;
}
