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
export { AIUsageRepository } from './ai-usage.repository';
export { BackupRepository } from './backup.repository';
export { UserBudgetSortRepository } from './user-budget-sort.repository';
export { AffiliateAnalyticsRepository } from './affiliate-analytics.repository';
export { ThemeRepository } from './theme.repository';
export { IconSetRepository } from './icon-set.repository';
export { GoogleFontsRepository } from './google-fonts.repository';
export { AppUpdateRepository } from './app-update.repository';
export { BaseRepository } from './base.repository';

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
export { createSubscriptionRepository } from './subscription.repository';
export { createAffiliateAnalyticsRepository } from './affiliate-analytics.repository';
export { createThemeRepository } from './theme.repository';
export { createIconSetRepository } from './icon-set.repository';
export { createGoogleFontsRepository } from './google-fonts.repository';
export { createAppUpdateRepository } from './app-update.repository';
export {
  OnboardingAnalyticsRepository,
  createOnboardingAnalyticsRepository,
} from './onboarding-analytics.repository';
