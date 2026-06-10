/**
 * Frontend type definitions re-exported from shared package
 * The repository layer will map between these and the database snake_case fields.
 */

import type { BudgetPermission } from '@my-eb-app/shared';

// Re-export all budget tracker types from shared (includes Settings)
export * from '@my-eb-app/shared/types/budget-tracker';

// Additional backend-specific type for budget sharing
export interface BudgetShare {
  id: string;
  budget_id: string;
  shared_by_user_id: string;
  shared_with_email: string;
  shared_with_user_id?: string;
  permission: BudgetPermission;
  accepted_at?: Date;
  expires_at?: Date;
  created_at: Date;
  budget_name?: string;
  shared_by_email?: string;
}
