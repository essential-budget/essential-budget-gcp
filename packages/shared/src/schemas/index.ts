import { z } from 'zod';

// Export all budget tracker schemas (abbreviated field names for frontend compatibility)
export * from './budget-tracker';

// Export validation helpers for reuse across the application
export * from './validation-helpers';

export * from './backup/backup.schema';

// Database user schema (normalized database version - different from frontend User type)
export const dbUserSchema = z.object({
  id: z.string().uuid(),
  firebase_uid: z.string(),
  email: z.string().email(),
  display_name: z.string().nullable().optional(),
  photo_url: z.string().url().nullable().optional(),
  created_at: z.date(),
  updated_at: z.date(),
});

export type DbUser = z.infer<typeof dbUserSchema>;

// Subscription schema
export const subscriptionSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  stripe_customer_id: z.string().nullable().optional(),
  stripe_subscription_id: z.string().nullable().optional(),
  status: z
    .enum(['free', 'trial', 'active', 'canceled', 'past_due', 'paused'])
    .default('free'),
  tier: z.enum(['free', 'basic', 'premium', 'enterprise']).default('free'),
  source: z.enum(['stripe', 'google_play', 'app_store']).nullable().optional(),
  current_period_start: z.date().nullable().optional(),
  current_period_end: z.date().nullable().optional(),
  cancel_at: z.date().nullable().optional(),
  canceled_at: z.date().nullable().optional(),
  trial_start: z.date().nullable().optional(),
  trial_end: z.date().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  created_at: z.date(),
  updated_at: z.date(),
});

export type Subscription = z.infer<typeof subscriptionSchema>;

// Database budget schema
export const dbBudgetSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  name: z.string(),
  description: z.string().nullable().optional(),
  amount: z.number(),
  currency: z.string().optional().default('USD'),
  period: z.enum(['monthly', 'weekly', 'yearly']),
  start_date: z.date(),
  end_date: z.date().nullable().optional(),
  color: z.string().nullable().optional(),
  icon: z.string().nullable().optional(),
  is_active: z.boolean().optional().default(true),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  created_at: z.date(),
  updated_at: z.date(),
});

export type DbBudget = z.infer<typeof dbBudgetSchema>;

// Database account schema
export const dbAccountSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  name: z.string(),
  type: z.enum(['checking', 'savings', 'credit']),
  balance: z.number().optional().default(0),
  currency: z.string().optional().default('USD'),
  institution_name: z.string().nullable().optional(),
  last_four: z.string().nullable().optional(),
  color: z.string().nullable().optional(),
  is_active: z.boolean().optional().default(true),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  created_at: z.date(),
  updated_at: z.date(),
});

export type DbAccount = z.infer<typeof dbAccountSchema>;

// Database category schema
export const dbCategorySchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  budget_id: z.string().uuid().nullable().optional(),
  name: z.string(),
  type: z.enum(['income', 'expense']),
  color: z.string().nullable().optional(),
  icon: z.string().nullable().optional(),
  parent_id: z.string().uuid().nullable().optional(),
  sort_order: z.number().optional().default(0),
  is_system: z.boolean().optional().default(false),
  created_at: z.date(),
  updated_at: z.date(),
});

export type DbCategory = z.infer<typeof dbCategorySchema>;

// Database item schema (transactions/scheduled events) - normalized version
export const dbItemSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  budget_id: z.string().uuid().nullable().optional(),
  account_id: z.string().uuid().nullable().optional(),
  category_id: z.string().uuid().nullable().optional(),
  name: z.string(),
  amount: z.number(),
  type: z.enum(['income', 'expense']),
  date: z.date(),
  is_recurring: z.boolean().optional().default(false),
  recurring_schedule: z.record(z.string(), z.unknown()).nullable().optional(), // Keep as JSONB
  status: z
    .enum(['pending', 'completed', 'cancelled'])
    .optional()
    .default('pending'),
  notes: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(), // Keep as JSONB
  created_at: z.date(),
  updated_at: z.date(),
});

export type DbItem = z.infer<typeof dbItemSchema>;

// Tag schema
export const tagSchema = z.object({
  id: z.string().uuid(),
  name: z.string().max(50),
  created_at: z.date(),
});

export type Tag = z.infer<typeof tagSchema>;

// Item-Tag relationship
export const itemTagSchema = z.object({
  item_id: z.string().uuid(),
  tag_id: z.string().uuid(),
  created_at: z.date(),
});

export type ItemTag = z.infer<typeof itemTagSchema>;

// Attachment schema
export const attachmentSchema = z.object({
  id: z.string().uuid(),
  item_id: z.string().uuid(),
  url: z.string(),
  type: z.string().nullable().optional(),
  name: z.string().max(255).nullable().optional(),
  size_bytes: z.number().nullable().optional(),
  uploaded_at: z.date(),
  created_at: z.date(),
});

export type Attachment = z.infer<typeof attachmentSchema>;

// Transaction hash schema for deduplication
export const transactionHashSchema = z.object({
  id: z.string().uuid(),
  item_id: z.string().uuid(),
  hash: z.string().max(64),
  source: z.string().max(50).nullable().optional(),
  created_at: z.date(),
});

export type TransactionHash = z.infer<typeof transactionHashSchema>;

// Extended item with relations (for queries)
export const dbItemWithRelationsSchema = dbItemSchema.extend({
  tags: z.array(tagSchema).optional(),
  attachments: z.array(attachmentSchema).optional(),
  transaction_hashes: z.array(transactionHashSchema).optional(),
});

export type DbItemWithRelations = z.infer<typeof dbItemWithRelationsSchema>;

// Budget share schema
export const budgetShareSchema = z.object({
  id: z.string().uuid(),
  budget_id: z.string().uuid(),
  shared_by_user_id: z.string().uuid(),
  shared_with_email: z.string().email(),
  shared_with_user_id: z.string().uuid().nullable().optional(),
  permission: z.enum(['view', 'edit', 'admin']).default('view'),
  accepted_at: z.date().nullable().optional(),
  expires_at: z.date().nullable().optional(),
  created_at: z.date(),
});

export type BudgetShare = z.infer<typeof budgetShareSchema>;

// Change schema (for real-time updates)
export const changeSchema = z.object({
  id: z.string().uuid(),
  user_id: z.string().uuid(),
  table_name: z.string(),
  operation: z.enum(['INSERT', 'UPDATE', 'DELETE']),
  record_id: z.string().uuid(),
  data: z.record(z.string(), z.unknown()).nullable().optional(),
  processed_at: z.date().nullable().optional(),
  created_at: z.date(),
});

export type Change = z.infer<typeof changeSchema>;

// DTOs for creating/updating entities
export const createBudgetDto = dbBudgetSchema.omit({
  id: true,
  user_id: true,
  created_at: true,
  updated_at: true,
});

export type CreateBudgetDto = z.infer<typeof createBudgetDto>;

export const updateBudgetDto = dbBudgetSchema.partial().omit({
  id: true,
  user_id: true,
  created_at: true,
  updated_at: true,
});

export type UpdateBudgetDto = z.infer<typeof updateBudgetDto>;

export const createItemDto = dbItemSchema.omit({
  id: true,
  user_id: true,
  created_at: true,
  updated_at: true,
});

export type CreateItemDto = z.infer<typeof createItemDto>;

export const updateItemDto = dbItemSchema.partial().omit({
  id: true,
  user_id: true,
  created_at: true,
  updated_at: true,
});

export type UpdateItemDto = z.infer<typeof updateItemDto>;

// DTOs for creating items with relations
export const createItemWithRelationsDto = z.object({
  ...createItemDto.shape,
  tags: z.array(z.string()).optional(), // Tag names to attach
  attachments: z
    .array(
      z.object({
        url: z.string(),
        type: z.string().optional(),
        name: z.string().optional(),
        size_bytes: z.number().optional(),
      }),
    )
    .optional(),
  transaction_hash: z.string().optional(), // Single hash for new transactions
});

export type CreateItemWithRelationsDto = z.infer<
  typeof createItemWithRelationsDto
>;

// Frontend error schema
export const frontendErrorSchema = z.object({
  error_name: z.string().max(255),
  error_message: z.string().max(2000),
  error_stack: z.string().max(10000).nullable().optional(),
  component_stack: z.string().max(10000).nullable().optional(),
  url: z.string().max(2000),
  user_agent: z.string().max(500).nullable().optional(),
  app_version: z.string().max(50).nullable().optional(),
});

export type FrontendError = z.infer<typeof frontendErrorSchema>;
