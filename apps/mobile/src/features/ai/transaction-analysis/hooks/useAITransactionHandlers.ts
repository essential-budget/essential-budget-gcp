import { useState } from 'react';
import { useHistory } from 'react-router-dom';
import { BackupRestoreService } from '@/services/BackupRestoreService';
import type { ValidatedBackupData } from '@my-eb-app/shared';
import type { PlaidAccountInfo } from '@/features/plaid';
import { linkPlaidAccountsToBudget } from '@/features/plaid/utils/linkPlaidAccountsToBudget';

export interface AIHandlerConfig {
  mode: 'budget' | 'accounts' | 'planner';
  budgetTrackerService: any;
  setBudgetCreationSuccess: (data: any) => void;
  /** Plaid accounts to link after budget creation (for AI budget from Plaid) */
  plaidAccountsToLink?: PlaidAccountInfo[];
}

export function useAITransactionHandlers(config: AIHandlerConfig) {
  const history = useHistory();

  const [error, setError] = useState('');
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [successMessage, setSuccessMessage] = useState('');

  const restoreBudgetFromBackup = async (backup: ValidatedBackupData) => {
    setValidationErrors([]);

    try {
      const backupService = new BackupRestoreService();
      const result = await backupService.restoreAIGeneratedBudget(
        backup,
        config.budgetTrackerService,
        false, // Copy-paste AI workflow - not integrated
      );

      if (!result.success) {
        if (result.errors && result.errors.length > 0) {
          setValidationErrors(result.errors);
          throw new Error('Backup validation failed');
        }
        throw new Error('Failed to restore budget');
      }

      // Link Plaid accounts to budget accounts if available
      if (config.plaidAccountsToLink && config.plaidAccountsToLink.length > 0) {
        await linkPlaidAccountsToBudget(
          result.budgetId,
          config.plaidAccountsToLink,
        );
      }

      const successData = {
        budgetName: backup.budget.nm,
        itemCount: result.itemCount,
        categoryCount: result.categoryCount,
        accountCount: result.accountCount,
        budgetId: result.budgetId,
      };

      config.setBudgetCreationSuccess(successData);
      history.push('/tracker/budgets');
    } catch (err) {
      console.error('Error creating budget:', err);
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to create budget. Please try again.',
      );
    }
  };

  const handleTransactionsAnalyzed = async (backup: ValidatedBackupData) => {
    if (config.mode === 'budget') {
      await restoreBudgetFromBackup(backup);
    } else {
      // Future: Handle account import for existing budget
      setError('Feature coming soon');
    }
  };

  return {
    error,
    setError,
    validationErrors,
    setValidationErrors,
    successMessage,
    setSuccessMessage,
    handleTransactionsAnalyzed,
  };
}
