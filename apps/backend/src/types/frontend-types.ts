/**
 * Frontend type definitions re-exported from shared package
 * The repository layer will map between these and the database snake_case fields.
 */

// Re-export all budget tracker types from shared
export * from '@my-eb-app/shared/types/budget-tracker';

// Add Settings type for user repository
export interface Settings {
  currency?: string;
  locale?: string;
  theme?: string;
  notifications?: boolean;
}

// Additional backend-specific type for budget sharing
export interface BudgetShare {
  id: string;
  budget_id: string;
  shared_by_user_id: string;
  shared_with_email: string;
  shared_with_user_id?: string;
  permission: 'view' | 'edit' | 'admin';
  accepted_at?: Date;
  expires_at?: Date;
  created_at: Date;
  budget_name?: string;
  shared_by_name?: string;
  shared_by_email?: string;
}