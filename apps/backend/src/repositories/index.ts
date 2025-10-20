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
export { BaseRepository } from './base.repository';

// Export factory functions (PREFERRED - use these for request isolation)
export { createUserRepository } from './user.repository';
export { createBudgetRepository } from './budget.repository';
export { createAccountRepository } from './account.repository';
export { createCategoryRepository } from './category.repository';
export { createItemRepository } from './item.repository';
export { createHistoryRepository } from './history.repository';
export { createItemEventChangeRepository } from './item-event-change.repository';
export { createBackupRepository } from './backup.repository';
export { createUserBudgetSortRepository } from './user-budget-sort.repository';

// Export singleton instances (DEPRECATED - avoid using in routes, risk of race conditions)
export { userRepository } from './user.repository';
export { budgetRepository } from './budget.repository';
export { accountRepository } from './account.repository';
export { categoryRepository } from './category.repository';
export { itemRepository } from './item.repository';
export { historyRepository } from './history.repository';
export { itemEventChangeRepository } from './item-event-change.repository';
export { subscriptionRepository } from './subscription.repository';
export { aiSessionRepository } from './ai-session.repository';
export { aiUsageRepository } from './ai-usage.repository';
export { backupRepository } from './backup.repository';