/**
 * Repository exports for backend data access layer
 * All repositories return data in the exact format expected by the frontend
 */

// Export repository classes
export { UserRepository } from './user.repository';
export { BudgetRepository } from './budget.repository';
export { AccountRepository } from './account.repository';
export { CategoryRepository } from './category.repository';
export { ItemRepository } from './item.repository';
export { HistoryRepository } from './history.repository';
export { ItemEventChangeRepository } from './item-event-change.repository';
export { SubscriptionRepository } from './subscription.repository';
export { AISessionRepository } from './ai-session.repository';
export { AIUsageRepository } from './ai-usage.repository';
export { BackupRepository } from './backup.repository';
export { UserBudgetSortRepository } from './user-budget-sort.repository';
export { AffiliateAnalyticsRepository } from './affiliate-analytics.repository';
export { BaseRepository } from './base.repository';
export { CustomIconRepository } from './custom-icon.repository';

// Export factory functions (REQUIRED - use these for request isolation)
export { createUserRepository } from './user.repository';
export { createBudgetRepository } from './budget.repository';
export { createAccountRepository } from './account.repository';
export { createCategoryRepository } from './category.repository';
export { createItemRepository } from './item.repository';
export { createHistoryRepository } from './history.repository';
export { createItemEventChangeRepository } from './item-event-change.repository';
export { createBackupRepository } from './backup.repository';
export { createUserBudgetSortRepository } from './user-budget-sort.repository';
export { createAIUsageRepository } from './ai-usage.repository';
export { createAISessionRepository } from './ai-session.repository';
export { createSubscriptionRepository } from './subscription.repository';
export { createAffiliateAnalyticsRepository } from './affiliate-analytics.repository';
export { createCustomIconRepository } from './custom-icon.repository';