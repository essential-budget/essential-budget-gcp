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
});

// Runtime account schema (includes ID, bgt, and timestamp)
export const AccountSchema = AccountBaseSchema.extend({
  // The account id (firebase uid)
  id: z.string(),
  // The budget id
  bgt: z.string(),
  // Updated at timestamp (ISO 8601 string from database)
  upd: z.string(),
});

// Account creation schema (for API)
export const CreateAccountSchema = AccountBaseSchema.partial().required({
  nm: true,
  bal: true,
  sort: true,
});

// Account update schema (for API)
export const UpdateAccountSchema = AccountBaseSchema.partial();

// Balance update schema (for API)
export const UpdateBalanceSchema = z.object({
  bal: z
    .number()
    .int('Balance must be an integer (stored in minor units, e.g., cents)'),
});

// Type exports
export type AccountBase = z.infer<typeof AccountBaseSchema>;
export type Account = z.infer<typeof AccountSchema>;
export type CreateAccount = z.infer<typeof CreateAccountSchema>;
export type UpdateAccount = z.infer<typeof UpdateAccountSchema>;
export type UpdateBalance = z.infer<typeof UpdateBalanceSchema>;
