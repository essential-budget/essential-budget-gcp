/**
 * Sample Budget Service
 * Creates pre-populated demo budgets for new users to help with onboarding.
 * Uses the backup restore function to create budgets from sample data.
 *
 * To update the sample data: modify SAMPLE_BUDGET_DATA below.
 * The format matches the backup JSON schema.
 */

import { sql as defaultSql } from '../db/config';
import { createBackupRepository } from '../repositories/backup.repository';
import type { RepositoryOptions } from '../repositories/base.repository';

interface SampleBudgetOptions {
  /** PostgreSQL user ID */
  pgUserId: string;
  /** Firebase UID for SSE routing */
  firebaseUid?: string;
  /** Correlation ID for logging */
  correlationId?: string;
}

interface SampleBudgetResult {
  budgetId: string;
  accountCount: number;
  categoryCount: number;
  itemCount: number;
}

/**
 * Sample budget data in backup JSON format.
 * Edit this object to update the sample budget that new users receive.
 *
 * Format reference:
 * - typ: 'I' = income, 'E' = expense
 * - par: parent category name (for child categories)
 * - act: account name
 * - cat: category name
 * - sch[].amt: amount in cents (positive for income, negative handled by restore)
 * - sch[].dts: days of month (32 = last day)
 * - sch[].dys: weekdays (1=Sun, 7=Sat)
 * - sch[].evy: interval (1 = every occurrence, 2 = every other, etc.)
 */
const SAMPLE_BUDGET_DATA = {
  backupDate: new Date().toISOString(),
  backupType: 'complete' as const,
  budget: {
    nm: 'Sample Budget',
    cur: 'USD',
  },
  accounts: [
    {
      nm: 'Checking',
      des: 'Primary transaction account.',
      bal: 1255671, // $12,556.71
      icn: 'wallet-outline',
      typ: 'checking' as const,
    },
  ],
  categories: [
    // Income
    { typ: 'I' as const, nm: 'Income', icn: 'trending-up-outline' },

    // Top-level expense categories (parents)
    { typ: 'E' as const, nm: 'Housing', icn: 'home-outline' },
    { typ: 'E' as const, nm: 'Transportation', icn: 'car-outline' },
    { typ: 'E' as const, nm: 'Food', icn: 'restaurant-outline' },
    { typ: 'E' as const, nm: 'Insurance', icn: 'shield-checkmark-outline' },
    { typ: 'E' as const, nm: 'Healthcare', icn: 'medkit-outline' },
    { typ: 'E' as const, nm: 'Services', icn: 'people-outline' },
    { typ: 'E' as const, nm: 'Pets', icn: 'paw-outline' },
    { typ: 'E' as const, nm: 'Entertainment', icn: 'game-controller-outline' },
    { typ: 'E' as const, nm: 'Holiday', icn: 'gift-outline' },
    { typ: 'E' as const, nm: 'Transfers', icn: 'swap-horizontal-outline' },

    // Child categories
    { typ: 'E' as const, nm: 'Rent', icn: 'business-outline', par: 'Housing' },
    {
      typ: 'E' as const,
      nm: 'Utilities',
      icn: 'flash-outline',
      par: 'Housing',
    },
    {
      typ: 'E' as const,
      nm: 'Maintenance',
      icn: 'hammer-outline',
      par: 'Housing',
    },
    {
      typ: 'E' as const,
      nm: 'Gas',
      icn: 'speedometer-outline',
      par: 'Transportation',
    },
    {
      typ: 'E' as const,
      nm: 'Car Payment',
      icn: 'key-outline',
      par: 'Transportation',
    },
    { typ: 'E' as const, nm: 'Groceries', icn: 'cart-outline', par: 'Food' },
    {
      typ: 'E' as const,
      nm: 'Dining Out',
      icn: 'restaurant-outline',
      par: 'Food',
    },
    {
      typ: 'E' as const,
      nm: 'Health Insurance',
      icn: 'fitness-outline',
      par: 'Insurance',
    },
    {
      typ: 'E' as const,
      nm: 'Dental Insurance',
      icn: 'happy-outline',
      par: 'Insurance',
    },
    {
      typ: 'E' as const,
      nm: 'Vision Insurance',
      icn: 'eye-outline',
      par: 'Insurance',
    },
    {
      typ: 'E' as const,
      nm: 'Life Insurance',
      icn: 'heart-outline',
      par: 'Insurance',
    },
    {
      typ: 'E' as const,
      nm: 'Home Insurance',
      icn: 'shield-checkmark-outline',
      par: 'Insurance',
    },
    {
      typ: 'E' as const,
      nm: 'Auto Insurance',
      icn: 'car-outline',
      par: 'Insurance',
    },
    {
      typ: 'E' as const,
      nm: 'Medical Care',
      icn: 'medkit-outline',
      par: 'Healthcare',
    },
    {
      typ: 'E' as const,
      nm: 'Medications',
      icn: 'medical-outline',
      par: 'Healthcare',
    },
    {
      typ: 'E' as const,
      nm: 'Childcare',
      icn: 'people-outline',
      par: 'Services',
    },
    {
      typ: 'E' as const,
      nm: 'Personal Services',
      icn: 'cut-outline',
      par: 'Services',
    },
    {
      typ: 'E' as const,
      nm: 'Home Services',
      icn: 'trash-outline',
      par: 'Services',
    },
    {
      typ: 'E' as const,
      nm: 'Subscriptions',
      icn: 'tv-outline',
      par: 'Entertainment',
    },
    { typ: 'E' as const, nm: 'Christmas', icn: 'gift-outline', par: 'Holiday' },
    {
      typ: 'E' as const,
      nm: 'Savings',
      icn: 'wallet-outline',
      par: 'Transfers',
    },
    {
      typ: 'E' as const,
      nm: 'Emergency Fund',
      icn: 'shield-outline',
      par: 'Transfers',
    },
  ],
  items: [
    // Income
    {
      nm: 'Primary Paycheck',
      des: 'Weekly paycheck deposit',
      act: 'Checking Account',
      cat: 'Income',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 80000,
          rep: true as const,
          weekly: true as const,
          dys: [6],
          evy: 1,
          beg: '2026-01-09',
          hasEnd: false,
        },
      ],
    },

    // Insurance
    {
      nm: 'Health Insurance Premium',
      des: 'Monthly health insurance premium',
      act: 'Checking Account',
      cat: 'Health Insurance',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 20645,
          rep: true as const,
          weekly: false as const,
          dts: [1],
          evy: 1,
          beg: '2026-02-01',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Vision Insurance Premium',
      des: 'Monthly vision insurance premium',
      act: 'Checking Account',
      cat: 'Vision Insurance',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 1055,
          rep: true as const,
          weekly: false as const,
          dts: [32],
          evy: 1,
          beg: '2026-01-31',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Dental Insurance Premium',
      des: 'Monthly dental insurance premium',
      act: 'Checking Account',
      cat: 'Dental Insurance',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 2412,
          rep: true as const,
          weekly: false as const,
          dts: [32],
          evy: 1,
          beg: '2026-01-31',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Life Insurance Premium',
      des: 'Monthly life insurance premium',
      act: 'Checking Account',
      cat: 'Life Insurance',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 3769,
          rep: true as const,
          weekly: false as const,
          dts: [5],
          evy: 1,
          beg: '2026-02-05',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Home Insurance Escrow',
      des: 'Monthly home insurance escrow payment',
      act: 'Checking Account',
      cat: 'Insurance',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 5576,
          rep: true as const,
          weekly: false as const,
          dts: [32],
          evy: 1,
          beg: '2026-01-31',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Auto Insurance Premium',
      des: 'Monthly auto insurance premium',
      act: 'Checking Account',
      cat: 'Auto Insurance',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 8591,
          rep: true as const,
          weekly: false as const,
          dts: [25],
          evy: 1,
          beg: '2026-01-25',
          hasEnd: false,
        },
      ],
    },

    // Housing
    {
      nm: 'Rent Payment',
      des: 'Monthly housing payment',
      act: 'Checking Account',
      cat: 'Rent',
      auto: false,
      trk: false,
      sch: [
        {
          amt: 60263,
          rep: true as const,
          weekly: false as const,
          dts: [32],
          evy: 1,
          beg: '2026-01-31',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'HOA Dues',
      des: 'Monthly HOA dues',
      act: 'Checking Account',
      cat: 'Housing',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 1507,
          rep: true as const,
          weekly: false as const,
          dts: [5],
          evy: 1,
          beg: '2026-02-05',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Home Repair Fund',
      des: 'Monthly transfer to home repair fund',
      act: 'Checking Account',
      cat: 'Maintenance',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 3014,
          rep: true as const,
          weekly: false as const,
          dts: [20],
          evy: 1,
          beg: '2026-01-20',
          hasEnd: false,
        },
      ],
    },

    // Utilities
    {
      nm: 'Internet',
      des: 'Monthly internet service',
      act: 'Checking Account',
      cat: 'Utilities',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 8000,
          rep: true as const,
          weekly: false as const,
          dts: [32],
          evy: 1,
          beg: '2026-01-31',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Water',
      des: 'Monthly water expense',
      act: 'Checking Account',
      cat: 'Utilities',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 2563,
          rep: true as const,
          weekly: false as const,
          dts: [10],
          evy: 1,
          beg: '2026-01-10',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Natural Gas',
      des: 'Monthly natural gas expense',
      act: 'Checking Account',
      cat: 'Utilities',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 4673,
          rep: true as const,
          weekly: false as const,
          dts: [15],
          evy: 1,
          beg: '2026-01-15',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Electric',
      des: 'Monthly electric expense',
      act: 'Checking Account',
      cat: 'Utilities',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 7084,
          rep: true as const,
          weekly: false as const,
          dts: [12],
          evy: 1,
          beg: '2026-01-12',
          hasEnd: false,
        },
      ],
    },

    // Transportation
    {
      nm: 'Auto Loan Payment',
      des: 'Monthly auto loan payment',
      act: 'Checking Account',
      cat: 'Car Payment',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 14621,
          rep: true as const,
          weekly: false as const,
          dts: [15],
          evy: 1,
          beg: '2026-01-15',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Gas',
      des: 'Weekly gas/fuel spending',
      act: 'Checking Account',
      cat: 'Gas',
      auto: false,
      trk: true,
      sch: [
        {
          amt: 2109,
          rep: true as const,
          weekly: true as const,
          dys: [6],
          evy: 1,
          beg: '2026-01-09',
          hasEnd: false,
        },
      ],
    },

    // Food
    {
      nm: 'Groceries',
      des: 'Weekly grocery shopping',
      act: 'Checking Account',
      cat: 'Groceries',
      auto: false,
      trk: true,
      sch: [
        {
          amt: 9556,
          rep: true as const,
          weekly: true as const,
          dys: [5],
          evy: 1,
          beg: '2026-01-08',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Dining Out',
      des: 'Bi-weekly dining out',
      act: 'Checking Account',
      cat: 'Dining Out',
      auto: false,
      trk: true,
      sch: [
        {
          amt: 3769,
          rep: true as const,
          weekly: true as const,
          dys: [7],
          evy: 2,
          beg: '2026-01-10',
          hasEnd: false,
        },
      ],
    },

    // Services
    {
      nm: 'School Lunch Funding',
      des: 'Monthly school lunch account deposit',
      act: 'Checking Account',
      cat: 'Childcare',
      auto: false,
      trk: false,
      sch: [
        {
          amt: 3014,
          rep: true as const,
          weekly: false as const,
          dts: [32],
          evy: 1,
          beg: '2026-01-31',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Baby Supplies',
      des: 'Monthly spending for baby supplies',
      act: 'Checking Account',
      cat: 'Childcare',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 11032,
          rep: true as const,
          weekly: false as const,
          dts: [15],
          evy: 1,
          beg: '2026-01-15',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Haircuts',
      des: 'Monthly haircuts',
      act: 'Checking Account',
      cat: 'Personal Services',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 2563,
          rep: true as const,
          weekly: false as const,
          dts: [15],
          evy: 1,
          beg: '2026-01-15',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Trash Service',
      des: 'Monthly trash service',
      act: 'Checking Account',
      cat: 'Home Services',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 1055,
          rep: true as const,
          weekly: false as const,
          dts: [10],
          evy: 1,
          beg: '2026-01-10',
          hasEnd: false,
        },
      ],
    },

    // Healthcare
    {
      nm: 'Pharmacy',
      des: 'Monthly pharmacy expense',
      act: 'Checking Account',
      cat: 'Medications',
      auto: false,
      trk: false,
      sch: [
        {
          amt: 1776,
          rep: true as const,
          weekly: false as const,
          dts: [32],
          evy: 1,
          beg: '2026-01-31',
          hasEnd: false,
        },
      ],
    },

    // Pets
    {
      nm: 'Pet Supplies',
      des: 'Monthly pet supplies',
      act: 'Checking Account',
      cat: 'Pets',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 1959,
          rep: true as const,
          weekly: false as const,
          dts: [10],
          evy: 1,
          beg: '2026-01-10',
          hasEnd: false,
        },
      ],
    },

    // Entertainment
    {
      nm: 'Cell Phone',
      des: 'Monthly cell phone service',
      act: 'Checking Account',
      cat: 'Subscriptions',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 4371,
          rep: true as const,
          weekly: false as const,
          dts: [8],
          evy: 1,
          beg: '2026-01-08',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Streaming Service',
      des: 'Monthly streaming subscription',
      act: 'Checking Account',
      cat: 'Subscriptions',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 1989,
          rep: true as const,
          weekly: false as const,
          dts: [5],
          evy: 1,
          beg: '2026-02-05',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Video Subscription',
      des: 'Monthly video subscription',
      act: 'Checking Account',
      cat: 'Subscriptions',
      auto: true,
      trk: false,
      sch: [
        {
          amt: 1500,
          rep: true as const,
          weekly: false as const,
          dts: [32],
          evy: 1,
          beg: '2026-01-31',
          hasEnd: false,
        },
      ],
    },

    // Holiday
    {
      nm: 'Christmas Presents',
      des: 'Annual Christmas gift budget',
      act: 'Checking Account',
      cat: 'Christmas',
      auto: false,
      trk: true,
      sch: [
        {
          amt: 30000,
          rep: true as const,
          weekly: false as const,
          dts: [15],
          evy: 12,
          beg: '2026-12-01',
          hasEnd: false,
        },
      ],
    },
    {
      nm: 'Christmas Tree',
      des: 'Annual Christmas tree purchase',
      act: 'Checking Account',
      cat: 'Christmas',
      auto: false,
      trk: false,
      sch: [
        {
          amt: 7500,
          rep: true as const,
          weekly: false as const,
          dts: [1],
          evy: 12,
          beg: '2026-12-01',
          hasEnd: false,
        },
      ],
    },
  ],
};

/**
 * Creates a sample budget using the backup restore function.
 * This ensures consistency with the backup/restore feature.
 */
export async function createSampleBudget(
  options: SampleBudgetOptions,
): Promise<SampleBudgetResult> {
  const { pgUserId, firebaseUid, correlationId } = options;

  // Create repository options (backup repository handles its own transaction)
  const repoOptions: RepositoryOptions = {
    correlationId,
    firebaseUid,
  };

  const backupRepo = createBackupRepository(repoOptions);

  // Use today as the schedule start date so schedules start from now
  const today = new Date().toISOString().split('T')[0];

  // Import the sample budget using the restore function
  const result = await backupRepo.importBudget(
    pgUserId,
    SAMPLE_BUDGET_DATA,
    'Sample Budget',
    today, // Start schedules from today
  );

  // Update user settings to select this budget
  await defaultSql`
    UPDATE user_settings
    SET last_selected_budget_id = ${result.budgetId}::uuid, updated_at = NOW()
    WHERE user_id = ${pgUserId}::uuid
  `;

  return {
    budgetId: result.budgetId,
    accountCount: result.accountCount,
    categoryCount: result.categoryCount,
    itemCount: result.itemCount,
  };
}

/**
 * Checks if a user already has any budgets (used to determine if sample budget should be created)
 */
export async function userHasBudgets(pgUserId: string): Promise<boolean> {
  const result = await defaultSql`
    SELECT EXISTS (
      SELECT 1 FROM budget_access ba
      WHERE ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    ) as has_budgets
  `;
  return result[0]?.has_budgets ?? false;
}
