import { z } from 'zod';
import {
  nameSchema,
  descriptionSchema,
  iconNameOptionalSchema,
  sortOrderSchema,
} from '../validation-helpers';

/**
 * Account Schema - Matches Account interface from budget-tracker.ts
 *
 * Note: clr (color) field was removed in favor of dynamic palette-based colors.
 * Colors are now computed at render time from the theme's palette based on
 * account sort order. See palette-color.utils.ts for details.
 */

// Account type enum - used to generate generic names when budget is made public
export const AccountTypeSchema = z.enum(['checking', 'savings']);
export type AccountType = z.infer<typeof AccountTypeSchema>;

// Base account schema (for backups - no ID, no bgt)
export const AccountBaseSchema = z.object({
  // Name
  nm: nameSchema,
  // Description
  des: descriptionSchema,
  // Balance
  bal: z.coerce
    .number()
    .int('Balance must be an integer (stored in minor units, e.g., cents)'),
  // Icon name (from BudgetingIcons enum)
  icn: iconNameOptionalSchema,
  // The sort order in the AccountsGrid.
  // For a new account, this is the highest sort order + 1.
  sort: sortOrderSchema,
  // Account type: checking or savings
  // Used to generate generic names when budget is made public
  typ: AccountTypeSchema.default('checking'),
});

// Runtime account schema (includes ID, bgt, and timestamp)
export const AccountSchema = AccountBaseSchema.extend({
  // The account id (firebase uid)
  id: z.string(),
  // The budget id
  bgt: z.string(),
  // Updated at timestamp (ISO 8601 string from database)
  upd: z.string(),
  // Version number for optimistic locking (increments on each update)
  ver: z.number().int().positive().optional(),
  // Plaid account ID (links to plaid_accounts.id for bank transaction syncing)
  plaidAccountId: z.string().nullish(),
});

// Account creation schema (for API)
// Note: typ defaults to 'checking' if not provided
export const CreateAccountSchema = AccountBaseSchema.partial()
  .required({
    nm: true,
    bal: true,
    sort: true,
  })
  .extend({
    typ: AccountTypeSchema.default('checking'),
  });

// Account update schema (for API)
export const UpdateAccountSchema = AccountBaseSchema.partial().extend({
  // Version for optimistic locking - if provided, update fails if version doesn't match
  ver: z.number().int().positive().optional(),
});

// Balance update schema (for API)
export const UpdateBalanceSchema = z.object({
  bal: z
    .number()
    .int('Balance must be an integer (stored in minor units, e.g., cents)'),
});

// Account delete query (DELETE /budgets/:budgetId/accounts/:id).
// With a replacement, the account's flows (and transfers into it) move there
// before it is deleted; the server checks that the replacement is another
// account in the same budget. Without one, the account's flows are deleted.
export const DeleteAccountQuerySchema = z.object({
  replacementAccountId: z.uuid().optional(),
});

// Type exports
export type AccountBase = z.infer<typeof AccountBaseSchema>;
export type Account = z.infer<typeof AccountSchema>;
export type CreateAccount = z.infer<typeof CreateAccountSchema>;
export type UpdateAccount = z.infer<typeof UpdateAccountSchema>;
export type UpdateBalance = z.infer<typeof UpdateBalanceSchema>;
export type DeleteAccountQuery = z.infer<typeof DeleteAccountQuerySchema>;
