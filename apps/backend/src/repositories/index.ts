/**
 * Repository exports for backend data access layer
 * All repositories return data in the exact Firestore format expected by the frontend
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
export { BaseRepository } from './base.repository';

// Export singleton instances where they exist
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