/**
 * Maps Plaid personal_finance_category primary values to budget category names,
 * types (I=Income, E=Expense), and icons.
 *
 * Icons use BudgetingIcons enum names (lucide icons), NOT ionicons.
 * See: apps/mobile/src/core/features/icons/generated/BudgetingIcons.ts
 *
 * Based on Plaid PFCv2 taxonomy.
 * See: https://plaid.com/documents/pfc-taxonomy-all.csv
 */

interface CategoryMapping {
  name: string;
  type: 'I' | 'E';
  icon: string;
}

const PLAID_CATEGORY_MAP: Record<string, CategoryMapping> = {
  // Income
  INCOME: { name: 'Income', type: 'I', icon: 'DollarSign' },

  // Expenses
  BANK_FEES: { name: 'Bank Fees', type: 'E', icon: 'Landmark' },
  ENTERTAINMENT: { name: 'Entertainment', type: 'E', icon: 'Film' },
  FOOD_AND_DRINK: { name: 'Food & Drink', type: 'E', icon: 'UtensilsCrossed' },
  GENERAL_MERCHANDISE: { name: 'Shopping', type: 'E', icon: 'ShoppingCart' },
  GENERAL_SERVICES: { name: 'Services', type: 'E', icon: 'Wrench' },
  GOVERNMENT_AND_NON_PROFIT: {
    name: 'Government & Taxes',
    type: 'E',
    icon: 'Building',
  },
  HOME_IMPROVEMENT: { name: 'Home', type: 'E', icon: 'House' },
  LOAN_PAYMENTS: { name: 'Loan Payments', type: 'E', icon: 'Receipt' },
  MEDICAL: { name: 'Healthcare', type: 'E', icon: 'Stethoscope' },
  PERSONAL_CARE: { name: 'Personal Care', type: 'E', icon: 'Smile' },
  RENT_AND_UTILITIES: { name: 'Rent & Utilities', type: 'E', icon: 'Zap' },
  TRANSPORTATION: { name: 'Transportation', type: 'E', icon: 'Car' },
  TRAVEL: { name: 'Travel', type: 'E', icon: 'Plane' },
  TRANSFER_IN: { name: 'Income', type: 'I', icon: 'DollarSign' },
  TRANSFER_OUT: { name: 'Transfers', type: 'E', icon: 'Wallet' },
};

const DEFAULT_EXPENSE: CategoryMapping = {
  name: 'Other Expenses',
  type: 'E',
  icon: 'Receipt',
};
const DEFAULT_INCOME: CategoryMapping = {
  name: 'Income',
  type: 'I',
  icon: 'DollarSign',
};

/**
 * Get a budget category for a Plaid recurring stream.
 *
 * @param categoryPrimary - Plaid's personal_finance_category.primary
 * @param streamType - 'inflow' or 'outflow'
 */
export function getPlaidCategoryMapping(
  categoryPrimary: string | null,
  streamType: string,
): CategoryMapping {
  if (streamType === 'inflow') {
    return categoryPrimary && PLAID_CATEGORY_MAP[categoryPrimary]?.type === 'I'
      ? PLAID_CATEGORY_MAP[categoryPrimary]
      : DEFAULT_INCOME;
  }

  if (categoryPrimary && PLAID_CATEGORY_MAP[categoryPrimary]) {
    return PLAID_CATEGORY_MAP[categoryPrimary];
  }

  return DEFAULT_EXPENSE;
}
