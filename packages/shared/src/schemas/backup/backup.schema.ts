import { z } from 'zod';
import {
  UserBaseSchema,
  BudgetBaseSchema,
  AccountBaseSchema,
  CategoryBaseSchema,
  ItemBaseSchema,
  HistoryBaseSchema,
  ChangeBaseSchema,
} from '../budget-tracker';

// Backup schema - matches existing backup file format exactly
export const BackupSchema = z.object({
  // Version string (e.g., "1.0")
  version: z.string(),

  // Backup metadata
  backupDate: z.string(), // ISO date string
  backupType: z.enum(['complete', 'partial']).optional(),

  // Single budget (not an array)
  budget: BudgetBaseSchema,

  // Top-level arrays matching existing structure
  accounts: z.array(AccountBaseSchema),
  categories: z.array(CategoryBaseSchema),
  items: z.array(ItemBaseSchema),

  // Optional collections
  history: z.array(HistoryBaseSchema).optional(),
  changes: z.array(ChangeBaseSchema).optional(),

  // Optional user info
  user: UserBaseSchema.optional(),
});

// Restore request schema (for API)
export const RestoreBackupSchema = z.object({
  backup: BackupSchema,
  options: z.object({
    overwrite: z.boolean().default(false),
    mergeStrategy: z.enum(['replace', 'merge', 'skip']).default('replace'),
  }).optional(),
});

// Backup export request schema (for API)
export const ExportBackupSchema = z.object({
  budgetIds: z.array(z.string()).optional(), // specific budgets to export
  includeHistory: z.boolean().default(true),
  includeChanges: z.boolean().default(true),
});

// Type exports
export type Backup = z.infer<typeof BackupSchema>;
export type RestoreBackup = z.infer<typeof RestoreBackupSchema>;
export type ExportBackup = z.infer<typeof ExportBackupSchema>;