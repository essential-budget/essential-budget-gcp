import { z } from 'zod';
import {
  dateStringSchema,
  iconEnumValues,
  colorRequiredSchema,
} from './validation-helpers';
import { BudgetBaseSchema } from './budget-tracker/budget.schema';
import { AccountBaseSchema } from './budget-tracker/account.schema';
import { CategoryBaseSchema } from './budget-tracker/category.schema';

/**
 * AI Budget Creation Schema
 *
 * Stricter version of backup schema specifically for AI budget creation:
 * - Only recurring schedules allowed (no one-time)
 * - Either dys (weekly) OR dts (monthly) is REQUIRED
 *
 * This generates proper JSON Schema for Vertex AI structured outputs.
 */

/**
 * AI Schedule Schema - ONLY recurring schedules with discriminated union
 * This ensures JSON Schema properly marks dys/dts as conditionally required
 */
const aiWeeklyScheduleSchema = z.object({
  amt: z.number().int().min(0),
  rep: z.literal(true),
  weekly: z.literal(true),
  dys: z.array(z.number().int().min(1).max(7)).min(1).max(7), // REQUIRED for weekly
  evy: z.number().int().min(1).max(99).optional(),
  beg: dateStringSchema,
  end: dateStringSchema.optional(),
  hasEnd: z.boolean().optional(),
});

const aiMonthlyScheduleSchema = z.object({
  amt: z.number().int().min(0),
  rep: z.literal(true),
  weekly: z.literal(false),
  dts: z.array(z.number().int().min(1).max(32)).min(1).max(32), // REQUIRED for monthly
  evy: z.number().int().min(1).max(99).optional(),
  beg: dateStringSchema,
  end: dateStringSchema.optional(),
  hasEnd: z.boolean().optional(),
});

/**
 * Discriminated union for schedules
 * JSON Schema will generate oneOf with proper required fields for each variant
 */
const aiScheduleSchema = z.discriminatedUnion('weekly', [
  aiWeeklyScheduleSchema,
  aiMonthlyScheduleSchema,
]);

/**
 * AI Item Schema - uses AI schedule schema
 */
const aiItemSchema = z.object({
  nm: z.string().min(1).max(50),
  des: z.string().max(1000).optional(),
  act: z.string().min(1).max(50), // Account name
  cat: z.string().min(1).max(50), // Category name
  // Accept null or empty strings from Gemini and convert to undefined
  xfr: z
    .string()
    .max(50)
    .nullish()
    .transform((val) => (!val ? undefined : val)), // Transfer destination account name
  auto: z.boolean(),
  trk: z.boolean().optional(),
  // Bank statement pattern for transaction matching (e.g., "NETFLIX.COM")
  bnk: z.string().max(100).nullish(),
  sch: z.array(aiScheduleSchema).min(1), // Use AI schedule schema
});

/**
 * Backup schema versions (omit sort field, same as backup.schema.ts)
 */
const aiBudgetSchema = BudgetBaseSchema.omit({ sort: true });
// Transform null to undefined for optional fields AI might return as null
const nullToUndefined = z
  .string()
  .nullish()
  .transform((val) => val ?? undefined);

const aiAccountSchema = AccountBaseSchema.omit({ sort: true })
  .extend({
    icn: z.enum(iconEnumValues), // REQUIRED - valid BudgetingIcons enum values (for JSON Schema generation)
    clr: colorRequiredSchema, // REQUIRED color
    bg: colorRequiredSchema, // REQUIRED color
    des: nullToUndefined, // Override to accept null from AI
  })
  .strip(); // Strip extra keys instead of erroring
const aiCategorySchema = CategoryBaseSchema.omit({ sort: true })
  .extend({
    icn: z.enum(iconEnumValues), // REQUIRED - valid BudgetingIcons enum values (for JSON Schema generation)
    clr: colorRequiredSchema, // REQUIRED color
    bg: colorRequiredSchema, // REQUIRED color
    des: nullToUndefined, // Override to accept null from AI
  })
  .strip(); // Strip extra keys instead of erroring

/**
 * AI Budget Data Schema - same as backup but with AI schedules
 */
export const aiBudgetDataSchema = z.object({
  backupDate: dateStringSchema,
  backupType: z.enum(['partial', 'complete']),
  budget: aiBudgetSchema,
  accounts: z.array(aiAccountSchema).min(1),
  categories: z.array(aiCategorySchema).min(1),
  items: z.array(aiItemSchema),
});

/**
 * Type exports
 */
export type AIBudgetData = z.infer<typeof aiBudgetDataSchema>;
export type AISchedule = z.infer<typeof aiScheduleSchema>;
export type AIWeeklySchedule = z.infer<typeof aiWeeklyScheduleSchema>;
export type AIMonthlySchedule = z.infer<typeof aiMonthlyScheduleSchema>;
