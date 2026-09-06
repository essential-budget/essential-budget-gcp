/**
 * Repository exports for backend data access layer
 * All repositories return data in the exact format expected by the frontend
 */

// Export repository classes
export { UserRepository } from './user.repository';
export { BudgetRepository } from './budget.repository';
export { AccountRepository } from './account.repository';
export { CategoryRepository } from './category.repository';
export { FlowRepository } from './flow.repository';
export { HistoryRepository } from './history.repository';
export { FlowEventChangeRepository } from './flow-event-change.repository';
export { SubscriptionRepository } from './subscription.repository';
export { AIUsageRepository } from './ai-usage.repository';
export { BackupRepository } from './backup.repository';
export { UserBudgetSortRepository } from './user-budget-sort.repository';
export { ThemeRepository } from './theme.repository';
export { IconSetRepository } from './icon-set.repository';
export { GoogleFontsRepository } from './google-fonts.repository';
export { AppUpdateRepository } from './app-update.repository';
export { ReceiptRepository } from './receipt.repository';
export { ReceiptProductRecordRepository } from './receipt-product-record.repository';
export { ReceiptPackageReadRepository } from './receipt-package-read.repository';
export { ShoppingListRepository } from './shopping-list.repository';
export { RecipeRepository } from './recipe.repository';
export { PublishedItemSetRepository } from './published-item-set.repository';
export { ProductMappingRepository } from './product-mapping.repository';
export { ReceiptSyncRuleRepository } from './receipt-sync-rule.repository';
export { FrontendErrorRepository } from './frontend-error.repository';
export { SupportRepository } from './support.repository';
export { SupportContextRepository } from './support-context.repository';
export { BaseRepository } from './base.repository';

// Export factory functions (REQUIRED - use these for request isolation)
export { createUserRepository } from './user.repository';
export { createBudgetRepository } from './budget.repository';
export { createAccountRepository } from './account.repository';
export { createCategoryRepository } from './category.repository';
export { createFlowRepository } from './flow.repository';
export { createHistoryRepository } from './history.repository';
export { createFlowEventChangeRepository } from './flow-event-change.repository';
export { createBackupRepository } from './backup.repository';
export { createUserBudgetSortRepository } from './user-budget-sort.repository';
export { createAIUsageRepository } from './ai-usage.repository';
export { createSubscriptionRepository } from './subscription.repository';
export { createThemeRepository } from './theme.repository';
export { createIconSetRepository } from './icon-set.repository';
export { createGoogleFontsRepository } from './google-fonts.repository';
export { createAppUpdateRepository } from './app-update.repository';
export { createReceiptRepository } from './receipt.repository';
export { createReceiptProductRecordRepository } from './receipt-product-record.repository';
export { createReceiptPackageReadRepository } from './receipt-package-read.repository';
export { createShoppingListRepository } from './shopping-list.repository';
export { createRecipeRepository } from './recipe.repository';
export { createPublishedItemSetRepository } from './published-item-set.repository';
export { createProductMappingRepository } from './product-mapping.repository';
export { createReceiptSyncRuleRepository } from './receipt-sync-rule.repository';
export { createReceiptShareSettingsRepository } from './receipt-share-settings.repository';
export { createFrontendErrorRepository } from './frontend-error.repository';
export { createSupportRepository } from './support.repository';
export { createSupportContextRepository } from './support-context.repository';
