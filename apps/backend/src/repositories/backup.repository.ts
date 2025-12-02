import { BaseRepository, type RepositoryOptions } from './base.repository';
import type {
  AccountRow,
  CategoryRow,
  ItemRow,
  BudgetRow,
  ScheduleRow,
  ScheduleMonthlyDateRow,
  ScheduleWeekdayRow,
} from '../db/types.generated';
import type {
  ValidatedBackupData as Backup,
  ValidatedBackupSchedule,
} from '@my-eb-app/shared/schemas';
import {
  validateBackupData,
  correctScheduleStartDate,
  DateUtils,
} from '@my-eb-app/shared';
import {
  createBudgetRepository,
  createAccountRepository,
  createCategoryRepository,
  createItemRepository,
  createCustomIconRepository,
} from './index';

/**
 * Backup Types
 *
 * Uses the shared Backup schema from @my-eb-app/shared/schemas as the single source of truth.
 * This ensures consistency between frontend, backend, and backup file formats.
 */

interface ImportResult {
  budgetId: string;
  itemCount: number;
  accountCount: number;
  categoryCount: number;
  customIconCount: number;
  customIconCategoryCount: number;
}

/**
 * Row type for icon_categories table (not yet in generated types)
 */
interface IconCategoryRow {
  id: number;
  name: string;
  sort_order: number;
  budget_id: string | null;
  is_system: boolean;
}

/**
 * Row type for budget_custom_icons with joined category name
 */
interface CustomIconWithCategoryRow {
  id: string;
  budget_id: string;
  icon_key: string;
  svg_content: string;
  name: string;
  is_ai_generated: boolean | null;
  icon_category_id: number | null;
  icon_category: string | null; // From JOIN with icon_categories
}

/**
 * BackupRepository - Handles all backup/restore data access
 *
 * This repository orchestrates backup and restore operations using existing
 * repositories (BudgetRepository, AccountRepository, CategoryRepository, ItemRepository).
 *
 * ARCHITECTURE:
 * - Uses executeInTransaction to create a transaction scope
 * - Creates repository instances with transactionClient option
 * - All repositories use this.sqlClient, so they participate in the same transaction
 * - Proper separation of concerns: backup logic coordinates, repositories handle data access
 *
 * KEY METHODS:
 * - exportBudget: Budget-specific export with frontend format transformations
 * - importBudget: Coordinates budget/account/category/item repositories in single transaction
 */
export class BackupRepository extends BaseRepository<unknown> {

  /**
   * Export a specific budget with all its data in frontend format
   */
  async exportBudget(userId: string, budgetId: string): Promise<Backup | null> {
    // Verify budget access (budgets don't have user_id, access is managed via budget_access table)
    const [budget] = await this.sqlClient<BudgetRow[]>`
      SELECT b.* FROM budgets b
      INNER JOIN budget_access ba ON ba.budget_id = b.id
      WHERE b.id = ${budgetId}
        AND ba.shared_with_user_id = ${userId}
        AND ba.permission IN ('view', 'edit', 'owner')
    `;

    if (!budget) {
      return null;
    }

    // Fetch all related data in parallel
    const [accounts, categories, items, schedules, monthlyDates, weekdays, customIcons, customIconCategories] =
      await Promise.all([
        this.sqlClient<AccountRow[]>`
        SELECT * FROM accounts
        WHERE budget_id = ${budgetId}
        ORDER BY sort_order, name
      `,
        this.sqlClient<CategoryRow[]>`
        SELECT * FROM categories
        WHERE budget_id = ${budgetId}
        ORDER BY sort_order, name
      `,
        this.sqlClient<ItemRow[]>`
        SELECT * FROM items
        WHERE budget_id = ${budgetId}
        ORDER BY sort_order, name
      `,
        // Get all schedules for items in this budget
        this.sqlClient<ScheduleRow[]>`
        SELECT s.* FROM schedules s
        INNER JOIN items i ON s.item_id = i.id
        WHERE i.budget_id = ${budgetId}
        ORDER BY s.item_id
      `,
        // Get monthly dates for schedules
        this.sqlClient<ScheduleMonthlyDateRow[]>`
        SELECT smd.* FROM schedule_monthly_dates smd
        INNER JOIN schedules s ON smd.schedule_id = s.id
        INNER JOIN items i ON s.item_id = i.id
        WHERE i.budget_id = ${budgetId}
        ORDER BY smd.schedule_id, smd.day_of_month
      `,
        // Get weekdays for schedules
        this.sqlClient<ScheduleWeekdayRow[]>`
        SELECT sw.* FROM schedule_weekdays sw
        INNER JOIN schedules s ON sw.schedule_id = s.id
        INNER JOIN items i ON s.item_id = i.id
        WHERE i.budget_id = ${budgetId}
        ORDER BY sw.schedule_id, sw.day_of_week
      `,
        // Get custom icons for this budget (use view which includes category name from join)
        this.sqlClient<CustomIconWithCategoryRow[]>`
        SELECT * FROM v_budget_custom_icons
        WHERE budget_id = ${budgetId}
        ORDER BY icon_key
      `,
        // Get custom icon categories for this budget (non-system categories only)
        this.sqlClient<IconCategoryRow[]>`
        SELECT * FROM icon_categories
        WHERE budget_id = ${budgetId}
          AND is_system = FALSE
        ORDER BY sort_order, name
      `,
      ]);

    // Build lookup maps for schedule-related data
    const monthlyDatesMap = new Map<string, number[]>();
    for (const md of monthlyDates) {
      if (!monthlyDatesMap.has(md.schedule_id)) {
        monthlyDatesMap.set(md.schedule_id, []);
      }
      monthlyDatesMap.get(md.schedule_id)!.push(md.day_of_month);
    }

    const weekdaysMap = new Map<string, number[]>();
    for (const wd of weekdays) {
      if (!weekdaysMap.has(wd.schedule_id)) {
        weekdaysMap.set(wd.schedule_id, []);
      }
      weekdaysMap.get(wd.schedule_id)!.push(wd.day_of_week);
    }

    const schedulesMap = new Map<string, ValidatedBackupSchedule[]>();
    for (const schedule of schedules) {
      if (!schedulesMap.has(schedule.item_id)) {
        schedulesMap.set(schedule.item_id, []);
      }

      // Transform schedule to backup format with date normalization
      // Must construct each discriminated union branch explicitly
      let backupSchedule: ValidatedBackupSchedule;

      if (schedule.is_repeating === false && schedule.one_time_date) {
        // One-time schedule
        const onDate = this.normalizeDateToNoonUTC(schedule.one_time_date);
        if (!onDate) {
          console.warn(`Skipping one-time schedule ${schedule.id}: invalid one_time_date`);
          continue;
        }
        backupSchedule = {
          amt: schedule.amount,
          rep: false as const,
          on: onDate.toISOString().split('T')[0],
        };
      } else if (schedule.is_weekly === true) {
        // Weekly recurring schedule
        const dys = weekdaysMap.get(schedule.id);
        const begDate = schedule.start_date ? this.normalizeDateToNoonUTC(schedule.start_date) : null;
        if (!dys || dys.length === 0 || !begDate) {
          console.warn(`Skipping weekly schedule ${schedule.id}: missing dys or beg`);
          continue;
        }
        backupSchedule = {
          amt: schedule.amount,
          rep: true as const,
          weekly: true as const,
          dys,
          evy: schedule.interval_every ?? undefined,
          beg: begDate.toISOString().split('T')[0],
          hasEnd: schedule.has_end ?? false,
          end: schedule.end_date
            ? this.normalizeDateToNoonUTC(schedule.end_date)?.toISOString().split('T')[0]
            : undefined,
        };
      } else {
        // Monthly recurring schedule (default)
        const dts = monthlyDatesMap.get(schedule.id);
        const begDate = schedule.start_date ? this.normalizeDateToNoonUTC(schedule.start_date) : null;
        if (!dts || dts.length === 0 || !begDate) {
          console.warn(`Skipping monthly schedule ${schedule.id}: missing dts or beg`);
          continue;
        }
        backupSchedule = {
          amt: schedule.amount,
          rep: true as const,
          weekly: false as const,
          dts,
          evy: schedule.interval_every ?? undefined,
          beg: begDate.toISOString().split('T')[0],
          hasEnd: schedule.has_end ?? false,
          end: schedule.end_date
            ? this.normalizeDateToNoonUTC(schedule.end_date)?.toISOString().split('T')[0]
            : undefined,
        };
      }

      schedulesMap.get(schedule.item_id)!.push(backupSchedule);
    }

    // Transform to shared Backup format
    // Note: sort property is omitted - items are exported in sort_order but field is not included
    const backupData: Backup = {
      backupDate: new Date().toISOString(),
      backupType: 'complete' as const,
      budget: {
        nm: budget.name,
        cur: budget.currency || 'USD',
      },
      accounts: accounts.map((a) => ({
        nm: a.name,
        des: a.description || '',
        bal: a.balance,
        clr: a.foreground_color || '',
        bg: a.background_color || '',
        icn: a.icon_name || '',
      })),
      categories: categories.map((c) => {
        // Convert parent ID to parent name for backup compatibility
        let parentName: string | undefined = undefined;
        if (c.parent_id) {
          const parentCategory = categories.find(
            (cat) => cat.id === c.parent_id,
          );
          if (parentCategory) {
            parentName = parentCategory.name;
          }
        }

        return {
          typ: c.type as 'I' | 'E' | 'T',
          nm: c.name,
          icn: c.icon_name || '',
          clr: c.foreground_color || '',
          bg: c.background_color || '',
          des: c.description ?? undefined,
          par: parentName,
        };
      }),
      items: items.map((i) => {
        // Look up account and category names from the arrays
        const account = accounts.find((a) => a.id === i.account_id);
        const category = categories.find((c) => c.id === i.category_id);
        const transferToAccount = i.transfer_to_account_id
          ? accounts.find((a) => a.id === i.transfer_to_account_id)
          : null;

        // Get schedules for this item
        const itemSchedules = schedulesMap.get(i.id) || [];

        return {
          nm: i.name,
          des: i.description ?? undefined,
          bnk: i.bank_description ?? undefined,
          act: account?.name || '', // Export account name
          cat: category?.name || '', // Export category name
          xfr: transferToAccount?.name, // Export transfer destination account name
          auto: i.auto_pay ?? false,
          trk: i.track_actuals ?? false,
          sch: itemSchedules, // Include actual schedule data
        };
      }),
      // Include custom icons if any exist
      ...(customIcons.length > 0 && {
        customIcons: customIcons.map((icon) => ({
          key: icon.icon_key,
          nm: icon.name,
          svg: icon.svg_content,
          ai: icon.is_ai_generated ?? false,
          cat: icon.icon_category ?? null,
        })),
      }),
      // Include custom icon categories if any exist (user-created only, not system)
      ...(customIconCategories.length > 0 && {
        customIconCategories: customIconCategories.map((cat) => ({
          nm: cat.name,
          sort: cat.sort_order,
        })),
      }),
    };

    return backupData;
  }

  /**
   * Import a budget from backup data using existing repositories
   */
  async importBudget(
    userId: string,
    data: unknown,
    newBudgetName: string,
    scheduleStartDate?: string,
  ): Promise<ImportResult> {
    // Validate backup data against Zod schema
    const validationResult = validateBackupData(data);

    if (!validationResult.success) {
      // Create a custom error that includes the errors array
      const error = new Error('Backup validation failed') as Error & {
        validationErrors?: string[];
      };
      error.validationErrors = validationResult.errors;
      throw error;
    }

    const validatedData = validationResult.data!;

    return this.executeInTransaction(async (tx) => {
      // Create repositories with transaction context
      const txOptions = {
        transactionClient: tx,
        correlationId: this.correlationId,
        firebaseUid: this.firebaseUid, // Pass Firebase UID for SSE routing
      };

      // Budget repository sends events (for budgets grid to show new budget)
      const budgetRepo = createBudgetRepository(txOptions);

      // Suppress events for accounts, categories, items, and custom icons during bulk restore
      // Frontend will fetch these when user selects the budget
      const suppressedOptions = { ...txOptions, suppressEvents: true };
      const accountRepo = createAccountRepository(suppressedOptions);
      const categoryRepo = createCategoryRepository(suppressedOptions);
      const itemRepo = createItemRepository(suppressedOptions);
      const customIconRepo = createCustomIconRepository(suppressedOptions);

      // Create the budget (sort order automatically managed by database trigger)
      const budget = await budgetRepo.create(userId, {
        nm: newBudgetName,
        cur: validatedData.budget.cur,
      });

      const budgetId = budget.id;

      // Create ID mappings for relationships (name-based since we're creating new entities)
      const accountIdMap: Record<string, string> = {};
      const categoryIdMap: Record<string, string> = {};
      let actualAccountCount = 0;
      let actualCategoryCount = 0;

      // Import accounts (override AI sort values to start at 100)
      console.log(
        `[RESTORE] Creating ${validatedData.accounts.length} accounts for budget ${budgetId}`,
      );
      for (let i = 0; i < validatedData.accounts.length; i++) {
        const accountData = validatedData.accounts[i];
        const account = await accountRepo.create(userId, {
          bgt: budgetId,
          nm: accountData.nm,
          des: accountData.des || '',
          bal: accountData.bal || 0,
          clr: accountData.clr || '',
          bg: accountData.bg || '',
          icn: accountData.icn || '',
          sort: 100 + i,
        });

        if (account && account.id) {
          accountIdMap[accountData.nm] = account.id;
          actualAccountCount++;
          console.log(
            `[RESTORE] Created account "${accountData.nm}" with ID: ${account.id}`,
          );
        } else {
          console.error(
            `[RESTORE] Failed to create account "${accountData.nm}"`,
          );
        }
      }
      console.log(
        `[RESTORE] Account creation complete. Created ${actualAccountCount} accounts. Map:`,
        accountIdMap,
      );

      // Import categories (two passes for parent relationships, override AI sort values to start at 100)
      const categoryData = validatedData.categories;

      // First pass: create all categories without parents
      for (let i = 0; i < categoryData.length; i++) {
        const catData = categoryData[i];
        const category = await categoryRepo.create(userId, {
          bgt: budgetId,
          typ: catData.typ as 'I' | 'E' | 'T',
          nm: catData.nm,
          des: catData.des || '',
          icn: catData.icn || '',
          clr: catData.clr || '',
          bg: catData.bg || '',
          sort: 100 + i,
        });

        if (category && category.id) {
          categoryIdMap[catData.nm] = category.id;
          actualCategoryCount++;
        }
      }

      // Second pass: update parent relationships
      for (const catData of categoryData) {
        if (catData.par && categoryIdMap[catData.par]) {
          await categoryRepo.update(userId, categoryIdMap[catData.nm], {
            par: categoryIdMap[catData.par],
          });
        }
      }

      // Import items (override AI sort values to start at 100)
      const startDate = scheduleStartDate
        ? new Date(scheduleStartDate)
        : new Date();
      let itemCount = 0;

      for (
        let itemIndex = 0;
        itemIndex < validatedData.items.length;
        itemIndex++
      ) {
        const itemData = validatedData.items[itemIndex];
        // Items use act/cat as names - look up IDs from the maps
        let accountId = accountIdMap[itemData.act];
        let categoryId = categoryIdMap[itemData.cat];
        let transferToAccountId = itemData.xfr ? accountIdMap[itemData.xfr] : undefined;

        // Auto-create missing account if needed
        if (!accountId && itemData.act) {
          const account = await accountRepo.create(userId, {
            bgt: budgetId,
            nm: itemData.act,
            des: 'Auto-created from item',
            bal: 0,
            clr: '',
            bg: '',
            icn: 'wallet-outline',
            sort: 100 + Object.keys(accountIdMap).length,
          });

          if (account && account.id) {
            accountIdMap[itemData.act] = account.id;
            accountId = account.id;
            actualAccountCount++;
          }
        }

        // Auto-create missing category if needed
        if (!categoryId && itemData.cat) {
          // Determine type based on common patterns
          const isIncome =
            itemData.cat.toLowerCase().includes('income') ||
            itemData.cat.toLowerCase().includes('salary') ||
            itemData.cat.toLowerCase().includes('paycheck');

          const category = await categoryRepo.create(userId, {
            bgt: budgetId,
            typ: isIncome ? 'I' : 'E',
            nm: itemData.cat,
            des: 'Auto-created from item',
            icn: isIncome ? 'cash-outline' : 'cart-outline',
            clr: '',
            bg: '',
            sort: 100 + Object.keys(categoryIdMap).length,
          });

          if (category && category.id) {
            categoryIdMap[itemData.cat] = category.id;
            categoryId = category.id;
            actualCategoryCount++;
          }
        }

        if (!accountId || !categoryId) {
          console.warn(
            `Skipping item ${itemData.nm}: unable to create account "${itemData.act}" or category "${itemData.cat}"`,
          );
          continue;
        }

        // Build schedules if they exist
        // Must handle one-time vs recurring schedules separately due to discriminated union
        const schedules: Array<{
          amt: number;
          rep: boolean;
          weekly?: boolean;
          evy?: number;
          on?: Date;
          dts?: number[];
          beg?: Date;
          hasEnd?: boolean;
          end?: Date;
          dys?: number[];
        }> = [];
        if (itemData.sch && itemData.sch.length > 0) {
          for (const sch of itemData.sch) {
            // One-time schedules (rep: false) - no date correction needed
            if (sch.rep === false) {
              schedules.push({
                amt: sch.amt,
                rep: false,
                on: sch.on ? new Date(sch.on) : undefined,
              });
              continue;
            }

            // Recurring schedules (rep: true) - need date correction
            const originalBeg = sch.beg ? new Date(sch.beg) : new Date();
            const originalEnd = sch.end ? new Date(sch.end) : undefined;

            // Determine which date to use as the base:
            // - If scheduleStartDate is provided (manual restore), use it for all items
            // - If not provided (AI budget), use each schedule's existing beg date
            const baseDate = scheduleStartDate ? startDate : originalBeg;
            const baseDateString = DateUtils.toDateAtNoon(baseDate)
              .toISOString()
              .split('T')[0];

            // Create a properly typed schedule for correction
            const backupScheduleWithDate: ValidatedBackupSchedule = sch.weekly === true
              ? { ...sch, beg: baseDateString }
              : { ...sch, beg: baseDateString };

            // Apply date correction to align with weekly/monthly schedules
            // This ensures the start date falls on one of the recurring days/dates
            const correctedSchedule = correctScheduleStartDate(
              backupScheduleWithDate,
              itemData.nm,
            );

            // Skip if correction returned a one-time schedule (shouldn't happen)
            if (correctedSchedule.rep === false) {
              continue;
            }

            // Calculate end date based on original duration
            // IMPORTANT: Use DateUtils.toDateAtNoon to avoid timezone issues
            const correctedBeg = correctedSchedule.beg
              ? DateUtils.toDateAtNoon(correctedSchedule.beg)
              : baseDate;
            const endDate =
              originalEnd && sch.hasEnd
                ? new Date(
                    correctedBeg.getTime() +
                      (originalEnd.getTime() - originalBeg.getTime()),
                  )
                : undefined;

            if (correctedSchedule.weekly === true) {
              schedules.push({
                amt: correctedSchedule.amt,
                rep: true,
                weekly: true,
                evy: correctedSchedule.evy,
                dys: correctedSchedule.dys,
                beg: correctedBeg,
                hasEnd: correctedSchedule.hasEnd,
                end: endDate,
              });
            } else if (correctedSchedule.weekly === false) {
              schedules.push({
                amt: correctedSchedule.amt,
                rep: true,
                weekly: false,
                evy: correctedSchedule.evy,
                dts: correctedSchedule.dts,
                beg: correctedBeg,
                hasEnd: correctedSchedule.hasEnd,
                end: endDate,
              });
            }
          }
        }

        console.log(
          `[RESTORE] Creating item "${itemData.nm}" with account ID: ${accountId} (name: "${itemData.act}"), category ID: ${categoryId} (name: "${itemData.cat}")`,
        );

        const createdItem = await itemRepo.create(userId, budgetId, {
          nm: itemData.nm,
          des: itemData.des,
          bnk: itemData.bnk,
          act: accountId,
          cat: categoryId,
          xfr: transferToAccountId,
          auto: itemData.auto || false,
          trk: itemData.trk || false,
          sort: 100 + itemIndex,
          sch: schedules,
        } as Parameters<typeof itemRepo.create>[2]);

        if (createdItem) {
          itemCount++;
          console.log(
            `[RESTORE] Item "${itemData.nm}" created with ID: ${createdItem.id}`,
          );
        } else {
          console.error(`[RESTORE] Failed to create item "${itemData.nm}"`);
        }
      }

      // Import custom icon categories if present in backup (must be before icons)
      let customIconCategoryCount = 0;
      if (
        validatedData.customIconCategories &&
        validatedData.customIconCategories.length > 0
      ) {
        console.log(
          `[RESTORE] Creating ${validatedData.customIconCategories.length} custom icon categories for budget ${budgetId}`,
        );

        for (const catData of validatedData.customIconCategories) {
          try {
            // Check if category name already exists for this budget
            const [existing] = await tx<Array<{ id: number }>>`
              SELECT id FROM icon_categories
              WHERE budget_id = ${budgetId} AND name = ${catData.nm}
            `;

            if (!existing) {
              await tx`
                INSERT INTO icon_categories (name, sort_order, budget_id, is_system)
                VALUES (${catData.nm}, ${catData.sort}, ${budgetId}, FALSE)
              `;
              customIconCategoryCount++;
              console.log(
                `[RESTORE] Created custom icon category "${catData.nm}"`,
              );
            } else {
              console.log(
                `[RESTORE] Custom icon category "${catData.nm}" already exists, skipping`,
              );
            }
          } catch (catError) {
            console.error(
              `[RESTORE] Failed to create custom icon category "${catData.nm}":`,
              catError,
            );
            // Continue with other categories - don't fail entire restore
          }
        }

        console.log(
          `[RESTORE] Custom icon category creation complete. Created ${customIconCategoryCount} categories.`,
        );
      }

      // Import custom icons if present in backup
      let customIconCount = 0;
      if (validatedData.customIcons && validatedData.customIcons.length > 0) {
        console.log(
          `[RESTORE] Creating ${validatedData.customIcons.length} custom icons for budget ${budgetId}`,
        );

        for (const iconData of validatedData.customIcons) {
          try {
            // Check if key already exists (shouldn't happen for new budget, but be safe)
            const existingKey = await customIconRepo.keyExists(budgetId, iconData.key);
            const iconKey = existingKey
              ? await customIconRepo.generateUniqueKey(budgetId, iconData.nm)
              : iconData.key;

            await customIconRepo.create(budgetId, {
              key: iconKey,
              nm: iconData.nm,
              svg: iconData.svg,
              ai: iconData.ai ?? false,
              cat: iconData.cat ?? null,
            });

            customIconCount++;
            console.log(
              `[RESTORE] Created custom icon "${iconData.nm}" (key: ${iconKey})`,
            );
          } catch (iconError) {
            console.error(
              `[RESTORE] Failed to create custom icon "${iconData.nm}":`,
              iconError,
            );
            // Continue with other icons - don't fail entire restore for one bad icon
          }
        }

        console.log(
          `[RESTORE] Custom icon creation complete. Created ${customIconCount} icons.`,
        );
      }

      return {
        budgetId,
        itemCount,
        accountCount: actualAccountCount,
        categoryCount: actualCategoryCount,
        customIconCount,
        customIconCategoryCount,
      };
    });
  }


  /**
   * Log audit event for backup/restore operations
   * NOTE: This is non-critical - if audit_logs table doesn't exist, we don't fail the operation
   */
  async logAuditEvent(
    userId: string,
    action: string,
    resource: string,
    resourceId: string | null,
    details: string,
  ): Promise<void> {
    try {
      await this.sqlClient`
        INSERT INTO audit_logs (
          user_id,
          action,
          resource,
          resource_id,
          details,
          created_at
        ) VALUES (
          ${userId},
          ${action},
          ${resource},
          ${resourceId},
          ${details},
          NOW()
        )
      `;
    } catch (error) {
      // Don't fail the operation if audit logging fails
      // This might happen if audit_logs table doesn't exist
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      console.warn('Failed to log audit event:', errorMessage);
    }
  }
}

/**
 * Factory function to create a new BackupRepository instance
 */
export function createBackupRepository(
  options?: RepositoryOptions,
): BackupRepository {
  return new BackupRepository(options);
}

