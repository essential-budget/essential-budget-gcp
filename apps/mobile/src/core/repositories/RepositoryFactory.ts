/**
 * Repository Factory
 * Centralized factory for creating API repository instances.
 * All repositories use the REST API backend with PostgreSQL.
 * No Firestore dependencies remain.
 */

// Budget Repositories
import { BudgetRepository } from '@/features/budget-tracker/budgets-mgmt/repositories/BudgetRepository';
import { ApiBudgetRepository } from '@/features/budget-tracker/budgets-mgmt/repositories/ApiBudgetRepository';

// Item Repositories
import { ItemRepository } from '@/features/budget-tracker/items-mgmt/repositories/ItemRepository';
import { ApiItemRepository } from '@/features/budget-tracker/items-mgmt/repositories/ApiItemRepository';

// Account Repositories
import { AccountRepository } from '@/features/budget-tracker/accounts-mgmt/repositories/AccountRepository';
import { ApiAccountRepository } from '@/features/budget-tracker/accounts-mgmt/repositories/ApiAccountRepository';

// Category Repositories
import { CategoryRepository } from '@/features/budget-tracker/categories-mgmt/repositories/CategoryRepository';
import { ApiCategoryRepository } from '@/features/budget-tracker/categories-mgmt/repositories/ApiCategoryRepository';

// History Repositories
import { HistoryRepository } from '@/features/budget-tracker/history/repositories/HistoryRepository';
import { ApiHistoryRepository } from '@/features/budget-tracker/history/repositories/ApiHistoryRepository';

import { Budget } from '@/features/budget-tracker/types';

/**
 * Factory for creating repository instances
 * All repositories use API implementations only
 */
export class RepositoryFactory {
  private static instances: Map<string, any> = new Map();

  /**
   * Create or get BudgetRepository instance
   */
  static getBudgetRepository(
    onBudgetSelected?: (budget: Budget) => Promise<void>
  ): BudgetRepository {
    const key = 'budget';

    if (!this.instances.has(key)) {
      const repository = new ApiBudgetRepository(onBudgetSelected);
      this.instances.set(key, repository);
    }

    return this.instances.get(key);
  }

  /**
   * Create or get ItemRepository instance
   */
  static getItemRepository(): ItemRepository {
    const key = 'item';

    if (!this.instances.has(key)) {
      const repository = new ApiItemRepository();
      this.instances.set(key, repository);
    }

    return this.instances.get(key);
  }

  /**
   * Create or get AccountRepository instance
   */
  static getAccountRepository(): AccountRepository {
    const key = 'account';

    if (!this.instances.has(key)) {
      const repository = new ApiAccountRepository();
      this.instances.set(key, repository);
    }

    return this.instances.get(key);
  }

  /**
   * Create or get CategoryRepository instance
   */
  static getCategoryRepository(): CategoryRepository {
    const key = 'category';

    if (!this.instances.has(key)) {
      const repository = new ApiCategoryRepository();
      this.instances.set(key, repository);
    }

    return this.instances.get(key);
  }

  /**
   * Create or get HistoryRepository instance
   */
  static getHistoryRepository(): HistoryRepository {
    const key = 'history';

    if (!this.instances.has(key)) {
      const repository = new ApiHistoryRepository();
      this.instances.set(key, repository);
    }

    return this.instances.get(key);
  }

  /**
   * Clear all repository instances
   * Useful for testing or when switching user context
   */
  static clearInstances(): void {
    // Dispose of all repositories
    this.instances.forEach((repository) => {
      if (repository.dispose && typeof repository.dispose === 'function') {
        repository.dispose();
      }
    });

    this.instances.clear();
    console.log('[RepositoryFactory] All repository instances cleared');
  }

  /**
   * Get repository statistics
   */
  static getStats(): {
    instanceCount: number;
    instances: string[];
  } {
    return {
      instanceCount: this.instances.size,
      instances: Array.from(this.instances.keys()),
    };
  }
}

// Export for convenience
export { RepositoryFactory as Repositories };