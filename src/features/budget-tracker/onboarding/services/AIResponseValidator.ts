import { BudgetIcons } from '@/core/features/icons/config/BudgetIcons';

export interface AIBudgetItem {
  name: string;
  amount: number;
  frequency: 'monthly' | 'weekly' | 'biweekly' | 'annual';
  dueDate?: number;
}

export interface AIBudgetCategory {
  name: string;
  icon: string;
  color: string;
  monthlyBudget: number;
  items: AIBudgetItem[];
}

export interface AIAccount {
  name: string;
  type: 'checking' | 'savings';
  balance: number;
  icon: string;
  color: string;
}

export interface AIResponse {
  budgets: AIBudgetCategory[];
  accounts: AIAccount[];
}

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  warnings: string[];
  data?: AIResponse;
}

export class AIResponseValidator {
  private static readonly VALID_COLORS = [
    'primary',
    'secondary',
    'tertiary',
    'success',
    'warning',
    'danger',
    'dark',
    'medium',
    'light'
  ];

  private static readonly VALID_FREQUENCIES = [
    'monthly',
    'weekly',
    'biweekly',
    'annual'
  ];

  private static readonly VALID_ACCOUNT_TYPES = ['checking', 'savings'];

  static validateAIResponse(jsonString: string): ValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];

    try {
      // Parse JSON
      const data = JSON.parse(jsonString) as AIResponse;

      // Validate structure
      if (!data || typeof data !== 'object') {
        errors.push('Response must be a valid JSON object');
        return { isValid: false, errors, warnings };
      }

      // Validate budgets array
      if (!Array.isArray(data.budgets)) {
        errors.push('Response must contain a "budgets" array');
      } else {
        data.budgets.forEach((budget, index) => {
          this.validateBudgetCategory(budget, index, errors, warnings);
        });
      }

      // Validate accounts array
      if (!Array.isArray(data.accounts)) {
        errors.push('Response must contain an "accounts" array');
      } else {
        data.accounts.forEach((account, index) => {
          this.validateAccount(account, index, errors, warnings);
        });
      }

      return {
        isValid: errors.length === 0,
        errors,
        warnings,
        data: errors.length === 0 ? data : undefined
      };
    } catch (error) {
      errors.push(`Invalid JSON: ${error instanceof Error ? error.message : 'Unknown error'}`);
      return { isValid: false, errors, warnings };
    }
  }

  private static validateBudgetCategory(
    budget: AIBudgetCategory,
    index: number,
    errors: string[],
    warnings: string[]
  ): void {
    const prefix = `Budget[${index}]`;

    // Validate name
    if (!budget.name || typeof budget.name !== 'string') {
      errors.push(`${prefix}: Missing or invalid name`);
    } else if (budget.name.length > 50) {
      warnings.push(`${prefix}: Name is too long (max 50 characters)`);
    }

    // Validate icon
    if (!budget.icon || typeof budget.icon !== 'string') {
      errors.push(`${prefix}: Missing or invalid icon`);
    } else {
      const validIcon = BudgetIcons.find(
        icon => icon.name.toLowerCase() === budget.icon.toLowerCase()
      );
      if (!validIcon) {
        warnings.push(`${prefix}: Unknown icon "${budget.icon}", will use default`);
      }
    }

    // Validate color
    if (!budget.color || typeof budget.color !== 'string') {
      errors.push(`${prefix}: Missing or invalid color`);
    } else if (!this.VALID_COLORS.includes(budget.color)) {
      warnings.push(`${prefix}: Invalid color "${budget.color}", will use default`);
    }

    // Validate monthlyBudget
    if (typeof budget.monthlyBudget !== 'number') {
      errors.push(`${prefix}: monthlyBudget must be a number`);
    } else if (budget.monthlyBudget < 0) {
      errors.push(`${prefix}: monthlyBudget cannot be negative`);
    } else if (budget.monthlyBudget > 1000000) {
      warnings.push(`${prefix}: monthlyBudget seems unusually high`);
    }

    // Validate items
    if (!Array.isArray(budget.items)) {
      errors.push(`${prefix}: items must be an array`);
    } else {
      budget.items.forEach((item, itemIndex) => {
        this.validateBudgetItem(item, `${prefix}.items[${itemIndex}]`, errors, warnings);
      });
    }
  }

  private static validateBudgetItem(
    item: AIBudgetItem,
    prefix: string,
    errors: string[],
    warnings: string[]
  ): void {
    // Validate name
    if (!item.name || typeof item.name !== 'string') {
      errors.push(`${prefix}: Missing or invalid name`);
    } else if (item.name.length > 100) {
      warnings.push(`${prefix}: Name is too long (max 100 characters)`);
    }

    // Validate amount
    if (typeof item.amount !== 'number') {
      errors.push(`${prefix}: amount must be a number`);
    } else if (item.amount < 0) {
      errors.push(`${prefix}: amount cannot be negative`);
    } else if (item.amount > 1000000) {
      warnings.push(`${prefix}: amount seems unusually high`);
    }

    // Validate frequency
    if (!item.frequency || !this.VALID_FREQUENCIES.includes(item.frequency)) {
      errors.push(`${prefix}: frequency must be one of: ${this.VALID_FREQUENCIES.join(', ')}`);
    }

    // Validate dueDate (optional)
    if (item.dueDate !== undefined) {
      if (typeof item.dueDate !== 'number') {
        errors.push(`${prefix}: dueDate must be a number`);
      } else if (item.dueDate < 1 || item.dueDate > 31) {
        errors.push(`${prefix}: dueDate must be between 1 and 31`);
      }
    }
  }

  private static validateAccount(
    account: AIAccount,
    index: number,
    errors: string[],
    warnings: string[]
  ): void {
    const prefix = `Account[${index}]`;

    // Validate name
    if (!account.name || typeof account.name !== 'string') {
      errors.push(`${prefix}: Missing or invalid name`);
    } else if (account.name.length > 50) {
      warnings.push(`${prefix}: Name is too long (max 50 characters)`);
    }

    // Validate type
    if (!account.type || !this.VALID_ACCOUNT_TYPES.includes(account.type)) {
      errors.push(`${prefix}: type must be one of: ${this.VALID_ACCOUNT_TYPES.join(', ')}`);
    }

    // Validate balance
    if (typeof account.balance !== 'number') {
      errors.push(`${prefix}: balance must be a number`);
    } else if (account.balance < -1000000) {
      warnings.push(`${prefix}: balance seems unusually low`);
    } else if (account.balance > 10000000) {
      warnings.push(`${prefix}: balance seems unusually high`);
    }

    // Validate icon
    if (!account.icon || typeof account.icon !== 'string') {
      errors.push(`${prefix}: Missing or invalid icon`);
    }

    // Validate color
    if (!account.color || typeof account.color !== 'string') {
      errors.push(`${prefix}: Missing or invalid color`);
    } else if (!this.VALID_COLORS.includes(account.color)) {
      warnings.push(`${prefix}: Invalid color "${account.color}", will use default`);
    }
  }

  static sanitizeResponse(data: AIResponse): AIResponse {
    // Sanitize and normalize the response data
    const sanitized: AIResponse = {
      budgets: [],
      accounts: []
    };

    // Sanitize budgets
    if (Array.isArray(data.budgets)) {
      sanitized.budgets = data.budgets.map(budget => ({
        name: this.sanitizeString(budget.name, 'Unnamed Category'),
        icon: this.sanitizeIcon(budget.icon),
        color: this.sanitizeColor(budget.color),
        monthlyBudget: this.sanitizeNumber(budget.monthlyBudget, 0, 1000000),
        items: Array.isArray(budget.items)
          ? budget.items.map(item => ({
              name: this.sanitizeString(item.name, 'Unnamed Item'),
              amount: this.sanitizeNumber(item.amount, 0, 1000000),
              frequency: this.sanitizeFrequency(item.frequency),
              dueDate: item.dueDate ? this.sanitizeNumber(item.dueDate, 1, 31) : undefined
            }))
          : []
      }));
    }

    // Sanitize accounts
    if (Array.isArray(data.accounts)) {
      sanitized.accounts = data.accounts.map(account => ({
        name: this.sanitizeString(account.name, 'Unnamed Account'),
        type: this.sanitizeAccountType(account.type),
        balance: this.sanitizeNumber(account.balance, -1000000, 10000000),
        icon: this.sanitizeIcon(account.icon),
        color: this.sanitizeColor(account.color)
      }));
    }

    return sanitized;
  }

  private static sanitizeString(value: unknown, defaultValue: string): string {
    if (typeof value !== 'string') return defaultValue;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed.substring(0, 100) : defaultValue;
  }

  private static sanitizeNumber(value: unknown, min: number, max: number): number {
    if (typeof value !== 'number' || isNaN(value)) return 0;
    return Math.max(min, Math.min(max, value));
  }

  private static sanitizeIcon(icon: unknown): string {
    if (typeof icon !== 'string') return 'Wallet';
    const validIcon = BudgetIcons.find(
      i => i.name.toLowerCase() === icon.toLowerCase()
    );
    return validIcon ? validIcon.name : 'Wallet';
  }

  private static sanitizeColor(color: unknown): string {
    if (typeof color !== 'string') return 'primary';
    return this.VALID_COLORS.includes(color) ? color : 'primary';
  }

  private static sanitizeFrequency(frequency: unknown): 'monthly' | 'weekly' | 'biweekly' | 'annual' {
    if (typeof frequency === 'string' && this.VALID_FREQUENCIES.includes(frequency as any)) {
      return frequency as any;
    }
    return 'monthly';
  }

  private static sanitizeAccountType(type: unknown): 'checking' | 'savings' {
    if (type === 'checking' || type === 'savings') return type;
    return 'checking';
  }
}