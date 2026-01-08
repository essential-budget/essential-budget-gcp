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

// Community theme and icon set for sample budget
// Created by user 'weston' and published as public community assets
const SAMPLE_THEME_NAME = 'Blue Theme';
const SAMPLE_ICON_SET_NAME = 'Modern Minimal';
const SAMPLE_CREATOR_USERNAME = 'weston';

/**
 * Sample budget data in backup JSON format.
 * This data is based on /Users/j/Downloads/Sample-Budget.json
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
      nm: 'Account 1',
      des: 'Primary transaction account.',
      bal: 1255671,
      icn: 'Wallet',
      typ: 'checking' as const,
    },
  ],
  categories: [
    { typ: 'E' as const, nm: 'Christmas', icn: 'Trees', par: 'Holiday' },
    { typ: 'E' as const, nm: 'Emergency Fund', icn: 'FolderKanban', par: 'Transfers' },
    { typ: 'I' as const, nm: 'Income', icn: 'TrendingUp' },
    { typ: 'E' as const, nm: 'Housing', icn: 'House' },
    { typ: 'E' as const, nm: 'Rent', icn: 'Building', par: 'Housing' },
    { typ: 'E' as const, nm: 'Utilities', icn: 'Zap', par: 'Housing' },
    { typ: 'E' as const, nm: 'Maintenance', icn: 'Wrench', par: 'Housing' },
    { typ: 'E' as const, nm: 'Transportation', icn: 'Car' },
    { typ: 'E' as const, nm: 'Gas', icn: 'Fuel', par: 'Transportation' },
    { typ: 'E' as const, nm: 'Car Payment', icn: 'Key', par: 'Transportation' },
    { typ: 'E' as const, nm: 'Food', icn: 'UtensilsCrossed' },
    { typ: 'E' as const, nm: 'Groceries', icn: 'ShoppingCart', par: 'Food' },
    { typ: 'E' as const, nm: 'Dining Out', icn: 'UtensilsCrossed', par: 'Food' },
    { typ: 'E' as const, nm: 'Insurance', icn: 'Shield' },
    { typ: 'E' as const, nm: 'Health Insurance', icn: 'Stethoscope', par: 'Insurance' },
    { typ: 'E' as const, nm: 'Dental Insurance', icn: 'Smile', par: 'Insurance' },
    { typ: 'E' as const, nm: 'Vision Insurance', icn: 'Eye', par: 'Insurance' },
    { typ: 'E' as const, nm: 'Life Insurance', icn: 'Heart', par: 'Insurance' },
    { typ: 'E' as const, nm: 'Home Insurance', icn: 'ShieldCheck', par: 'Insurance' },
    { typ: 'E' as const, nm: 'Auto Insurance', icn: 'Car', par: 'Insurance' },
    { typ: 'E' as const, nm: 'Healthcare', icn: 'Pill' },
    { typ: 'E' as const, nm: 'Medical Care', icn: 'CreditCard', par: 'Healthcare' },
    { typ: 'E' as const, nm: 'Medications', icn: 'Pill', par: 'Healthcare' },
    { typ: 'E' as const, nm: 'Services', icn: 'Users' },
    { typ: 'E' as const, nm: 'Childcare', icn: 'Baby', par: 'Services' },
    { typ: 'E' as const, nm: 'Personal Services', icn: 'Scissors', par: 'Services' },
    { typ: 'E' as const, nm: 'Home Services', icn: 'Trash2', par: 'Services' },
    { typ: 'E' as const, nm: 'Pets', icn: 'Dog' },
    { typ: 'E' as const, nm: 'Entertainment', icn: 'Gamepad2' },
    { typ: 'E' as const, nm: 'Holiday', icn: 'Gift' },
    { typ: 'E' as const, nm: 'Subscriptions', icn: 'Tv', par: 'Entertainment' },
    { typ: 'E' as const, nm: 'Savings', icn: 'FolderKanban', par: 'Transfers' },
    { typ: 'E' as const, nm: 'Transfers', icn: 'FolderKanban' },
  ],
  items: [
    {
      nm: 'Primary Paycheck',
      des: 'Primary weekly paycheck deposit, identified as a recurring transaction each week.',
      bnk: 'PRIMARY PAYCHECK',
      act: 'Account 1',
      cat: 'Income',
      auto: true,
      trk: false,
      sch: [{ amt: 80000, rep: true as const, weekly: true as const, dys: [6], evy: 1, beg: '2026-01-09', hasEnd: false }],
    },
    {
      nm: 'Health Insurance Premium',
      des: 'Monthly health insurance premium, identified as a recurring transaction on the 1st of each month.',
      bnk: 'HEALTH INSURANCE',
      act: 'Account 1',
      cat: 'Health Insurance',
      auto: true,
      trk: false,
      sch: [{ amt: 20645, rep: true as const, weekly: false as const, dts: [1], evy: 1, beg: '2026-02-01', hasEnd: false }],
    },
    {
      nm: 'Vision Insurance Premium',
      des: 'Monthly vision insurance premium, identified as a recurring transaction on the 1st of each month.',
      bnk: 'VISION INSURANCE',
      act: 'Account 1',
      cat: 'Vision Insurance',
      auto: true,
      trk: false,
      sch: [{ amt: 1055, rep: true as const, weekly: false as const, dts: [32], evy: 1, beg: '2026-01-31', hasEnd: false }],
    },
    {
      nm: 'Dental Insurance Premium',
      des: 'Monthly dental insurance premium, identified as a recurring transaction on the 1st of each month.',
      bnk: 'DENTAL INSURANCE',
      act: 'Account 1',
      cat: 'Dental Insurance',
      auto: true,
      trk: false,
      sch: [{ amt: 2412, rep: true as const, weekly: false as const, dts: [32], evy: 1, beg: '2026-01-31', hasEnd: false }],
    },
    {
      nm: 'Life Insurance Premium',
      des: 'Monthly life insurance premium, identified as a recurring transaction on the 5th of each month.',
      bnk: 'LIFE INSURANCE',
      act: 'Account 1',
      cat: 'Life Insurance',
      auto: true,
      trk: false,
      sch: [{ amt: 3769, rep: true as const, weekly: false as const, dts: [5], evy: 1, beg: '2026-02-05', hasEnd: false }],
    },
    {
      nm: 'Software Subscription',
      des: 'Monthly software subscription, identified as a recurring transaction on the 1st of each month.',
      bnk: 'SOFTWARE SUBSCRIPTION',
      act: 'Account 1',
      cat: 'Subscriptions',
      auto: true,
      trk: false,
      sch: [{ amt: 392, rep: true as const, weekly: false as const, dts: [1], evy: 1, beg: '2026-02-01', hasEnd: false }],
    },
    {
      nm: 'Streaming Service',
      des: 'Monthly streaming service subscription, identified as a recurring transaction on the 5th of each month.',
      bnk: 'SOFTWARE SUBSCRIPTION - STREAMING SERVICE',
      act: 'Account 1',
      cat: 'Subscriptions',
      auto: true,
      trk: false,
      sch: [
        { amt: 1387, rep: true as const, weekly: false as const, dts: [5], evy: 1, beg: '2026-02-05', hasEnd: false },
        { amt: 602, rep: true as const, weekly: false as const, dts: [5], evy: 1, beg: '2026-02-05', hasEnd: false },
      ],
    },
    {
      nm: 'Rent Payment',
      des: 'Monthly housing payment, identified as a recurring transaction on the 1st of each month.',
      bnk: 'MORTGAGE PAYMENT',
      act: 'Account 1',
      cat: 'Rent',
      auto: false,
      trk: false,
      sch: [{ amt: 60263, rep: true as const, weekly: false as const, dts: [32], evy: 1, beg: '2026-01-31', hasEnd: false }],
    },
    {
      nm: 'HOA Dues',
      des: 'Monthly HOA dues, identified as a recurring transaction on the 5th of each month.',
      bnk: 'HOA MONTHLY DUES',
      act: 'Account 1',
      cat: 'Housing',
      auto: true,
      trk: false,
      sch: [{ amt: 1507, rep: true as const, weekly: false as const, dts: [5], evy: 1, beg: '2026-02-05', hasEnd: false }],
    },
    {
      nm: 'Home Repair Fund',
      des: 'Monthly transfer to home repair fund, identified as a recurring transaction on the 20th of each month.',
      bnk: 'HOME REPAIR FUND',
      act: 'Account 1',
      cat: 'Maintenance',
      auto: true,
      trk: false,
      sch: [{ amt: 3014, rep: true as const, weekly: false as const, dts: [20], evy: 1, beg: '2026-01-20', hasEnd: false }],
    },
    {
      nm: 'Home Insurance Escrow',
      des: 'Monthly home insurance escrow payment, identified as a recurring transaction on the 1st of each month.',
      bnk: 'HOME INSURANCE ESCROW',
      act: 'Account 1',
      cat: 'Insurance',
      auto: true,
      trk: false,
      sch: [{ amt: 5576, rep: true as const, weekly: false as const, dts: [32], evy: 1, beg: '2026-01-31', hasEnd: false }],
    },
    {
      nm: 'School Lunch Funding',
      des: 'Monthly deposit to school lunch account, identified as a recurring transaction on the 1st of each month.',
      bnk: 'SCHOOL LUNCH ACCOUNT',
      act: 'Account 1',
      cat: 'Childcare',
      auto: false,
      trk: false,
      sch: [{ amt: 3014, rep: true as const, weekly: false as const, dts: [32], evy: 1, beg: '2026-01-31', hasEnd: false }],
    },
    {
      nm: 'Baby Supplies',
      des: 'Monthly spending for baby supplies, identified as a recurring transaction on the 15th of each month.',
      bnk: 'MONTHLY BABY SUPPLIES',
      act: 'Account 1',
      cat: 'Childcare',
      auto: true,
      trk: false,
      sch: [{ amt: 11032, rep: true as const, weekly: false as const, dts: [15], evy: 1, beg: '2026-01-15', hasEnd: false }],
    },
    {
      nm: 'Cell Phone Bill',
      des: 'Monthly cell phone service bill, identified as a recurring transaction on the 8th of each month.',
      bnk: 'CELL PHONE SERVICE',
      act: 'Account 1',
      cat: 'Subscriptions',
      auto: true,
      trk: false,
      sch: [{ amt: 4371, rep: true as const, weekly: false as const, dts: [8], evy: 1, beg: '2026-01-08', hasEnd: false }],
    },
    {
      nm: 'Internet Bill',
      des: 'Monthly internet service bill, identified as a recurring transaction on the 8th of each month.',
      bnk: 'FIBER INTERNET',
      act: 'Account 1',
      cat: 'Utilities',
      auto: true,
      trk: false,
      sch: [{ amt: 8000, rep: true as const, weekly: false as const, dts: [32], evy: 1, beg: '2026-01-31', hasEnd: false }],
    },
    {
      nm: 'Water Bill',
      des: 'Monthly water utility bill, identified as a recurring transaction on the 10th of each month.',
      bnk: 'WATER UTILITY BILL',
      act: 'Account 1',
      cat: 'Utilities',
      auto: true,
      trk: false,
      sch: [{ amt: 2563, rep: true as const, weekly: false as const, dts: [10], evy: 1, beg: '2026-01-10', hasEnd: false }],
    },
    {
      nm: 'Natural Gas Bill',
      des: 'Monthly natural gas bill, identified as a recurring transaction on the 15th of each month.',
      bnk: 'NATURAL GAS BILL',
      act: 'Account 1',
      cat: 'Utilities',
      auto: true,
      trk: false,
      sch: [{ amt: 4673, rep: true as const, weekly: false as const, dts: [15], evy: 1, beg: '2026-01-15', hasEnd: false }],
    },
    {
      nm: 'Electric Bill',
      des: 'Monthly electric bill, identified as a recurring transaction on the 12th of each month.',
      bnk: 'ELECTRIC COMPANY',
      act: 'Account 1',
      cat: 'Utilities',
      auto: true,
      trk: false,
      sch: [{ amt: 7084, rep: true as const, weekly: false as const, dts: [12], evy: 1, beg: '2026-01-12', hasEnd: false }],
    },
    {
      nm: 'Trash Service Bill',
      des: 'Monthly trash service bill, identified as a recurring transaction on the 10th of each month.',
      bnk: 'TRASH SERVICE',
      act: 'Account 1',
      cat: 'Home Services',
      auto: true,
      trk: false,
      sch: [{ amt: 1055, rep: true as const, weekly: false as const, dts: [10], evy: 1, beg: '2026-01-10', hasEnd: false }],
    },
    {
      nm: 'Pet Supplies',
      des: 'Monthly spending for pet supplies, identified as a recurring transaction on the 10th of each month.',
      bnk: 'PET SUPPLIES',
      act: 'Account 1',
      cat: 'Pets',
      auto: true,
      trk: false,
      sch: [{ amt: 1959, rep: true as const, weekly: false as const, dts: [10], evy: 1, beg: '2026-01-10', hasEnd: false }],
    },
    {
      nm: 'Auto Loan Payment',
      des: 'Monthly auto loan payment, identified as a recurring transaction on the 15th of each month.',
      bnk: 'AUTO LOAN PAYMENT',
      act: 'Account 1',
      cat: 'Car Payment',
      auto: true,
      trk: false,
      sch: [{ amt: 14621, rep: true as const, weekly: false as const, dts: [15], evy: 1, beg: '2026-01-15', hasEnd: false }],
    },
    {
      nm: 'Auto Insurance Premium',
      des: 'Monthly auto insurance premium, identified as a recurring transaction on the 25th of each month.',
      bnk: 'AUTO INSURANCE',
      act: 'Account 1',
      cat: 'Auto Insurance',
      auto: true,
      trk: false,
      sch: [{ amt: 8591, rep: true as const, weekly: false as const, dts: [25], evy: 1, beg: '2026-01-25', hasEnd: false }],
    },
    {
      nm: 'Haircuts',
      des: 'Monthly expense for haircuts, identified as a recurring transaction on the 15th of each month.',
      bnk: 'HAIRCUTS',
      act: 'Account 1',
      cat: 'Personal Services',
      auto: true,
      trk: false,
      sch: [{ amt: 2563, rep: true as const, weekly: false as const, dts: [15], evy: 1, beg: '2026-01-15', hasEnd: false }],
    },
    {
      nm: 'Pharmacy',
      des: 'Monthly pharmacy expense, identified as a recurring transaction on the 4th of each month.',
      bnk: 'PHARMACY',
      act: 'Account 1',
      cat: 'Medications',
      auto: false,
      trk: false,
      sch: [{ amt: 1776, rep: true as const, weekly: false as const, dts: [32], evy: 1, beg: '2026-01-31', hasEnd: false }],
    },
    {
      nm: 'Groceries',
      des: 'Weekly grocery spending, identified from transactions consistently occurring every 7 days on Thursdays.',
      act: 'Account 1',
      cat: 'Food',
      auto: false,
      trk: true,
      sch: [{ amt: 9556, rep: true as const, weekly: true as const, dys: [5], evy: 1, beg: '2026-01-08', hasEnd: false }],
    },
    {
      nm: 'Gas',
      des: 'Weekly gas/fuel spending, identified from transactions consistently occurring every 7 days on Fridays.',
      act: 'Account 1',
      cat: 'Transportation',
      auto: false,
      trk: true,
      sch: [{ amt: 2109, rep: true as const, weekly: true as const, dys: [6], evy: 1, beg: '2026-01-09', hasEnd: false }],
    },
    {
      nm: 'Dining Out',
      des: 'Bi-weekly dining out spending, identified from transactions consistently occurring every 14 days on Saturdays.',
      act: 'Account 1',
      cat: 'Dining Out',
      auto: false,
      trk: true,
      sch: [{ amt: 3769, rep: true as const, weekly: true as const, dys: [7], evy: 2, beg: '2026-01-10', hasEnd: false }],
    },
    {
      nm: 'Christmas Presents',
      act: 'Account 1',
      cat: 'Christmas',
      auto: false,
      trk: true,
      sch: [{ amt: 30000, rep: true as const, weekly: false as const, dts: [1], evy: 12, beg: '2026-12-01', hasEnd: false }],
    },
    {
      nm: 'Christmas Tree',
      act: 'Account 1',
      cat: 'Christmas',
      auto: false,
      trk: false,
      sch: [{ amt: 7500, rep: true as const, weekly: false as const, dts: [1], evy: 12, beg: '2026-12-01', hasEnd: false }],
    },
    {
      nm: 'Video Subscription',
      act: 'Account 1',
      cat: 'Subscriptions',
      auto: true,
      trk: false,
      sch: [{ amt: 1500, rep: true as const, weekly: false as const, dts: [32], evy: 1, beg: '2026-01-31', hasEnd: false }],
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

  // Look up the community theme and icon set BEFORE creating the budget
  // This allows them to be included in the initial creation (and SSE event)
  // Note: user_id/creator_id can be NULL if creator deleted their account (published assets are retained)
  console.log('[SAMPLE BUDGET] Looking up theme:', SAMPLE_THEME_NAME, 'by creator:', SAMPLE_CREATOR_USERNAME);
  const themeResult = await defaultSql<Array<{ id: string }>>`
    SELECT t.id FROM user_themes t
    LEFT JOIN users u ON u.id = t.user_id
    WHERE t.name = ${SAMPLE_THEME_NAME}
      AND (u.username = ${SAMPLE_CREATOR_USERNAME} OR t.user_id IS NULL)
      AND t.is_public = TRUE
    LIMIT 1
  `;
  const themeId = themeResult[0]?.id;
  console.log('[SAMPLE BUDGET] Theme lookup result:', themeResult, 'themeId:', themeId);

  console.log('[SAMPLE BUDGET] Looking up icon set:', SAMPLE_ICON_SET_NAME, 'by creator:', SAMPLE_CREATOR_USERNAME);
  const iconSetResult = await defaultSql<Array<{ id: string }>>`
    SELECT s.id FROM icon_sets s
    LEFT JOIN users u ON u.id = s.creator_id
    WHERE s.name = ${SAMPLE_ICON_SET_NAME}
      AND (u.username = ${SAMPLE_CREATOR_USERNAME} OR s.creator_id IS NULL)
      AND s.is_public = TRUE
    LIMIT 1
  `;
  const iconSetId = iconSetResult[0]?.id;
  console.log('[SAMPLE BUDGET] Icon set lookup result:', iconSetResult, 'iconSetId:', iconSetId);

  // Create repository options (backup repository handles its own transaction)
  const repoOptions: RepositoryOptions = {
    correlationId,
    firebaseUid,
  };

  const backupRepo = createBackupRepository(repoOptions);

  // Use today as the schedule start date so schedules start from now
  const today = new Date().toISOString().split('T')[0];

  // Build sample data with theme and icon set IDs included
  // The backup repository validates and applies these during budget creation
  const sampleDataWithTheme = {
    ...SAMPLE_BUDGET_DATA,
    budget: {
      ...SAMPLE_BUDGET_DATA.budget,
      ...(themeId && { thmId: themeId }),
      ...(iconSetId && { icnSetId: iconSetId }),
    },
  };
  console.log('[SAMPLE BUDGET] Budget data being passed to importBudget:', sampleDataWithTheme.budget);

  // Import the sample budget using the restore function
  const result = await backupRepo.importBudget(
    pgUserId,
    sampleDataWithTheme,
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
