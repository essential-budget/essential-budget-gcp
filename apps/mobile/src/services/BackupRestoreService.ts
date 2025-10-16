import { format } from 'date-fns';
import { saveFile } from '../utils/fileSaver';
import { DateUtils, validateBackupData as validateBackupDataSchema } from '@my-eb-app/shared';
import { auth } from '@/core/config/firebase-config';
import { buildApiUrl } from '@/config/api';
import type {
  ValidatedBackupData,
  ValidatedBackupBudget,
  ValidatedBackupAccount,
  ValidatedBackupCategory,
  ValidatedBackupItem,
  ValidatedBackupSchedule,
} from '@my-eb-app/shared';

export interface BackupOptions {
  budgetId: string;
  includeAccountBalances: boolean;
  selectedItemIds?: string[];
}

export interface RestoreOptions {
  targetType: 'new';
  newBudgetName: string;
  scheduleStartDate: Date;
}

export interface RestoreResult {
  success: boolean;
  budgetId: string;
  itemCount: number;
  accountCount: number;
  categoryCount: number;
  errors?: string[];
}

export interface ValidationResult {
  valid: boolean;
  itemCount: number;
  accounts: ValidatedBackupAccount[];
  categories: ValidatedBackupCategory[];
  budget?: ValidatedBackupBudget;
  errors?: string[];
}

// Use shared types for backup data
export type BackupData = ValidatedBackupData;
export type BackupBudget = ValidatedBackupBudget;
export type BackupAccount = ValidatedBackupAccount;
export type BackupCategory = ValidatedBackupCategory;
export type BackupItem = ValidatedBackupItem;
export type BackupSchedule = ValidatedBackupSchedule;

export class BackupRestoreService {
  private getUserTimezone(): string {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return 'UTC';
    }
  }

  private async getAuthToken(): Promise<string> {
    const user = auth.currentUser;
    if (!user) {
      throw new Error('Not authenticated');
    }
    return user.getIdToken();
  }

  private async request<T>(method: string, path: string, body?: any): Promise<T> {
    const token = await this.getAuthToken();
    const url = buildApiUrl(path);

    const response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-Timezone': this.getUserTimezone(),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

    if (!response.ok) {
      // Try to parse JSON error response first
      const contentType = response.headers.get('content-type');
      if (contentType?.includes('application/json')) {
        try {
          const errorData = await response.json();
          // If there are validation errors, attach them to the error object
          if (errorData.validationErrors && Array.isArray(errorData.validationErrors)) {
            const error = new Error(errorData.error || 'Validation failed') as Error & { validationErrors?: string[] };
            error.validationErrors = errorData.validationErrors;
            throw error;
          }
          throw new Error(errorData.message || errorData.error || 'API error');
        } catch (parseError) {
          if ((parseError as any).validationErrors) {
            throw parseError; // Re-throw if it's our custom validation error
          }
          // If JSON parsing failed, fall through to text handling
        }
      }

      const errorText = await response.text();
      throw new Error(`API error: ${response.status} - ${errorText}`);
    }

    return response.json();
  }

  async createBackup(options: BackupOptions): Promise<void> {
    const { budgetId } = options;

    try {
      // Fetch backup data from backend API
      const backupData = await this.request<BackupData>('GET', `/api/backup/budget/${budgetId}`);

      const json = JSON.stringify(backupData, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const fileName = this.generateBackupFileName(
        backupData.budget.nm,
        backupData.backupType,
      );

      await saveFile(blob, fileName, 'application/json');
    } catch (error) {
      console.error('Error creating backup:', error);
      throw new Error(`Failed to create backup: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Parse a backup file and return the data as BackupData
   * @param file - The backup file to parse
   * @returns Parsed BackupData object
   * @throws Error if file is not valid JSON
   */
  async parseBackupFile(file: File): Promise<BackupData> {
    const text = await file.text();
    return JSON.parse(text);
  }

  /**
   * Validate backup data using local Zod schema validation
   * @param data - The backup data to validate (can come from file or AI)
   * @returns ValidationResult with validation status and details
   */
  async validateBackupData(data: BackupData): Promise<ValidationResult> {
    try {
      const result = validateBackupDataSchema(data);

      if (result.success && result.data) {
        return {
          valid: true,
          itemCount: result.data.items?.length || 0,
          accounts: result.data.accounts || [],
          categories: result.data.categories || [],
          budget: result.data.budget,
          errors: undefined,
        };
      } else {
        return {
          valid: false,
          itemCount: 0,
          accounts: [],
          categories: [],
          errors: result.errors || ['Validation failed'],
        };
      }
    } catch (error: any) {
      return {
        valid: false,
        itemCount: 0,
        accounts: [],
        categories: [],
        errors: [`Validation failed: ${error.message}`],
      };
    }
  }

  /**
   * Validate a backup file (convenience method that parses then validates)
   * @param file - The backup file to validate
   * @returns ValidationResult with validation status and details
   */
  async validateBackupFile(file: File): Promise<ValidationResult> {
    try {
      const data = await this.parseBackupFile(file);
      return await this.validateBackupData(data);
    } catch (jsonError: any) {
      return {
        valid: false,
        itemCount: 0,
        accounts: [],
        categories: [],
        errors: [`Invalid JSON format: ${jsonError.message}`],
      };
    }
  }

  /**
   * Restore a budget from backup data
   * This is the single method for restoring budgets, used by both:
   * - Manual restore (from uploaded files)
   * - AI budget generation (from AI-generated data)
   *
   * @param data - The validated backup data
   * @param options - Restore options (budget name, start date)
   * @returns RestoreResult with success status and created budget details
   */
  async restoreFromBackupData(
    data: BackupData,
    options: RestoreOptions,
  ): Promise<RestoreResult> {
    try {
      return await this.request<RestoreResult>('POST', '/api/backup/budget', {
        data,
        newBudgetName: options.newBudgetName,
        scheduleStartDate: options.scheduleStartDate.toISOString()
      });
    } catch (error: any) {
      console.error('Error restoring backup:', error);

      // Check if this error has validation errors attached
      const validationErrors = error.validationErrors;
      const errors = validationErrors && Array.isArray(validationErrors)
        ? validationErrors
        : [error.message || 'Failed to restore backup'];

      return {
        success: false,
        budgetId: '',
        itemCount: 0,
        accountCount: 0,
        categoryCount: 0,
        errors,
      };
    }
  }

  /**
   * Generate a unique budget name by appending a number if the name already exists
   * @param baseName - The base name to use
   * @param budgetTrackerService - Service to check existing budgets
   * @returns A unique budget name
   */
  async generateUniqueBudgetName(
    baseName: string,
    budgetTrackerService: any
  ): Promise<string> {
    try {
      const existingBudgets = await budgetTrackerService.getBudgets();
      const activeBudgets = existingBudgets.filter((b: any) => !b.x);

      const nameExists = activeBudgets.some((b: any) => b.nm === baseName);
      if (!nameExists) {
        return baseName;
      }

      let counter = 2;
      while (activeBudgets.some((b: any) => b.nm === `${baseName} ${counter}`)) {
        counter++;
      }

      return `${baseName} ${counter}`;
    } catch (error) {
      console.error('Error checking existing budgets:', error);
      return baseName;
    }
  }

  /**
   * Restore an AI-generated budget from backup data
   * This is the single method for AI budget creation, handling:
   * - Generating a unique budget name
   * - Setting AI flags and metadata
   * - Restoring the budget
   * - Selecting the new budget
   *
   * @param backup - The validated backup data from AI
   * @param budgetTrackerService - Service to interact with budgets
   * @param isPremium - Whether the user has premium (for integrated AI)
   * @returns RestoreResult with success status and created budget details
   */
  async restoreAIGeneratedBudget(
    backup: ValidatedBackupData,
    budgetTrackerService: any,
    isPremium: boolean
  ): Promise<RestoreResult> {
    const uniqueBudgetName = await this.generateUniqueBudgetName(
      backup.budget.nm,
      budgetTrackerService
    );

    const backupData: BackupData = {
      backupDate: DateUtils.toDateAtNoon(new Date()).toISOString(),
      backupType: 'complete' as const,
      budget: {
        ...backup.budget,
        ai: true,
        int: isPremium,
      },
      accounts: backup.accounts,
      categories: backup.categories,
      items: backup.items,
    };

    const result = await this.restoreFromBackupData(backupData, {
      targetType: 'new',
      newBudgetName: uniqueBudgetName,
      scheduleStartDate: DateUtils.toDateAtNoon(new Date()),
    });

    if (result.success) {
      // Load budgets to include the newly created one
      await budgetTrackerService.loadBudgets();
      // Select the new budget
      await budgetTrackerService.selectBudget(result.budgetId);
    }

    return result;
  }

  private generateBackupFileName(budgetName: string, type: string): string {
    const date = format(DateUtils.toDateAtNoon(new Date()), 'yyyy-MM-dd');
    const suffix = type === 'partial' ? 'partial' : 'backup';
    return `${budgetName.replace(/[^a-z0-9]/gi, '_')}_${suffix}_${date}.json`;
  }
}
