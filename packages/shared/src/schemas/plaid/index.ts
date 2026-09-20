import { z } from 'zod';
import { PLAID_MAX_CONNECTED_ACCOUNTS } from '../../constants/plaid-limits';

// ============================================
// Request Schemas
// ============================================

export const ExchangeTokenRequestSchema = z.object({
  publicToken: z.string().min(1, 'Public token is required'),
});

export const FetchTransactionsRequestSchema = z.object({
  accountIds: z
    .array(z.string().uuid('Invalid account ID format'))
    .min(1, 'At least one account is required')
    .max(
      PLAID_MAX_CONNECTED_ACCOUNTS,
      `Maximum ${PLAID_MAX_CONNECTED_ACCOUNTS} accounts allowed`,
    ),
});

export const GetStoredTransactionsRequestSchema = z.object({
  accountIds: z
    .array(z.string().uuid('Invalid account ID format'))
    .min(1, 'At least one account is required')
    .max(
      PLAID_MAX_CONNECTED_ACCOUNTS,
      `Maximum ${PLAID_MAX_CONNECTED_ACCOUNTS} accounts allowed`,
    ),
  limit: z.number().int().min(1).max(2000).optional().default(1000),
});

export const RefreshLinkTokenRequestSchema = z.object({
  itemId: z.string().uuid('Invalid item ID format'),
});

export const LinkBudgetAccountRequestSchema = z.object({
  budgetAccountId: z.string().uuid('Invalid budget account ID format'),
});

// ============================================
// Response Schemas
// ============================================

export const CreateLinkTokenResponseSchema = z.object({
  linkToken: z.string(),
  expiration: z.string(),
});

export const PlaidAccountSchema = z.object({
  id: z.string().uuid(),
  plaidAccountId: z.string(),
  name: z.string(),
  officialName: z.string().nullable(),
  type: z.string(),
  subtype: z.string().nullable(),
  mask: z.string().nullable(),
  budgetAccountId: z.string().uuid().nullable(),
  lastFetchedBalance: z.number().nullable(),
  lastFetchedAt: z.string().nullable(),
});

export const PlaidItemSchema = z.object({
  id: z.string().uuid(),
  plaidItemId: z.string(),
  institutionId: z.string().nullable(),
  institutionName: z.string().nullable(),
  /** Base64-encoded PNG (152x152) from Plaid, or null when no logo is available. */
  institutionLogo: z.string().nullable().optional(),
  status: z.enum(['active', 'requires_update', 'disabled']),
  accounts: z.array(PlaidAccountSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const ExchangeTokenResponseSchema = z.object({
  itemId: z.string().uuid(),
  plaidItemId: z.string(),
  institutionName: z.string().nullable(),
  accounts: z.array(
    z.object({
      id: z.string().uuid(),
      plaidAccountId: z.string(),
      name: z.string(),
      officialName: z.string().nullable(),
      type: z.string(),
      subtype: z.string().nullable(),
      mask: z.string().nullable(),
    }),
  ),
});

export const GetAccountsResponseSchema = z.object({
  items: z.array(PlaidItemSchema),
});

export const NormalizedPlaidTransactionSchema = z.object({
  plaidTransactionId: z.string(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD format'),
  description: z.string(),
  amount: z.number().int(),
  hash: z.string().regex(/^[a-f0-9]{16}$/, 'Hash must be 16 hex characters'),
});

export const AccountSyncSummarySchema = z.object({
  accountId: z.string().uuid(),
  accountName: z.string(),
  totalTransactions: z.number().int().nonnegative(),
  newTransactions: z.number().int().nonnegative(),
  alreadyMatched: z.number().int().nonnegative(),
});

export const TransactionSyncResponseSchema = z.object({
  accounts: z.array(AccountSyncSummarySchema),
  transactions: z.array(NormalizedPlaidTransactionSchema),
  summary: z.object({
    totalFetched: z.number().int().nonnegative(),
    newCount: z.number().int().nonnegative(),
    duplicateCount: z.number().int().nonnegative(),
  }),
});

export const BalanceResponseSchema = z.object({
  balances: z.array(
    z.object({
      accountId: z.string().uuid(),
      budgetAccountId: z.string().uuid().nullable(),
      current: z.number().int(),
      available: z.number().int().nullable(),
      limit: z.number().int().nullable(),
      lastUpdated: z.string().nullable(),
    }),
  ),
});

// ============================================
// Type Exports
// ============================================

export type ExchangeTokenRequest = z.infer<typeof ExchangeTokenRequestSchema>;
export type FetchTransactionsRequest = z.infer<
  typeof FetchTransactionsRequestSchema
>;
export type RefreshLinkTokenRequest = z.infer<
  typeof RefreshLinkTokenRequestSchema
>;
export type LinkBudgetAccountRequest = z.infer<
  typeof LinkBudgetAccountRequestSchema
>;
export type CreateLinkTokenResponse = z.infer<
  typeof CreateLinkTokenResponseSchema
>;
export type PlaidAccount = z.infer<typeof PlaidAccountSchema>;
export type PlaidItem = z.infer<typeof PlaidItemSchema>;
export type ExchangeTokenResponse = z.infer<typeof ExchangeTokenResponseSchema>;
export type GetAccountsResponse = z.infer<typeof GetAccountsResponseSchema>;
export type NormalizedPlaidTransaction = z.infer<
  typeof NormalizedPlaidTransactionSchema
>;
export type AccountSyncSummary = z.infer<typeof AccountSyncSummarySchema>;
export type TransactionSyncResponse = z.infer<
  typeof TransactionSyncResponseSchema
>;
export type BalanceResponse = z.infer<typeof BalanceResponseSchema>;

// ============================================
// Recurring Streams / Subscriptions Schemas
// ============================================

export const RecurringFrequencySchema = z.enum([
  'UNKNOWN',
  'WEEKLY',
  'BIWEEKLY',
  'SEMI_MONTHLY',
  'MONTHLY',
  'ANNUALLY',
]);

export const RecurringStreamStatusSchema = z.enum([
  'UNKNOWN',
  'MATURE',
  'EARLY_DETECTION',
  'TOMBSTONED',
]);

export const RecurringStreamSchema = z.object({
  id: z.string().uuid(), // Our database ID
  plaidAccountId: z.string().uuid(), // FK to plaid_accounts
  streamId: z.string(), // Plaid's stream_id
  streamType: z.enum(['inflow', 'outflow']),
  merchantName: z.string().nullable(), // merchant_name
  description: z.string(), // description
  frequency: RecurringFrequencySchema, // frequency enum
  averageAmount: z.number().int(), // average_amount.amount * 100 (cents)
  lastAmount: z.number().int(), // last_amount.amount * 100 (cents)
  firstDate: z.string(), // first_date (YYYY-MM-DD)
  lastDate: z.string(), // last_date (YYYY-MM-DD)
  predictedNextDate: z.string().nullable(), // predicted_next_date
  isActive: z.boolean(), // is_active
  status: RecurringStreamStatusSchema, // status enum
  categoryPrimary: z.string().nullable(), // personal_finance_category.primary
  categoryDetailed: z.string().nullable(), // personal_finance_category.detailed
  isoCurrencyCode: z.string(), // iso_currency_code
});

export const GetSubscriptionsResponseSchema = z.object({
  subscriptions: z.array(RecurringStreamSchema),
  lastUpdated: z.string().nullable(), // ISO 8601 timestamp
  hasStaleData: z.boolean(), // True if data > 24h old
});

export type RecurringFrequency = z.infer<typeof RecurringFrequencySchema>;
export type RecurringStreamStatus = z.infer<typeof RecurringStreamStatusSchema>;
export type RecurringStream = z.infer<typeof RecurringStreamSchema>;
export type GetSubscriptionsResponse = z.infer<
  typeof GetSubscriptionsResponseSchema
>;

// NOTE: Stream Suggestions schemas (SuggestedSchedule, SuggestionNew, SuggestionStale,
// MatchedPair, StreamSuggestionsResponse) were removed. Budget analysis now uses
// BudgetAnalysisResponseSchema from packages/shared/src/schemas/budget-analysis.schema.ts.
