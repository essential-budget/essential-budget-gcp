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
  createReceiptRepository,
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
}

// Receipt backup row shapes (receipts tables are not in types.generated yet;
// regenerate with db:generate-types after migration 074 and swap these out)
interface ReceiptBackupRow {
  id: string;
  paid_from_account_id: string | null;
  parse_status: string;
  merchant_raw: string | null;
  merchant_normalized: string | null;
  store_address_raw: string | null;
  store_city: string | null;
  store_state: string | null;
  store_postal: string | null;
  store_country: string | null;
  receipt_date: Date | null;
  subtotal_amount: number | null;
  tax_amount: number | null;
  tip_amount: number | null;
  total_amount: number | null;
  currency: string;
  image_path: string | null;
  thumbnail_path: string | null;
  image_phash: string | null;
  image_sha256: string | null;
  parse_model: string | null;
  parse_confidence: string | number | null;
  user_corrected: boolean;
  fingerprint: string | null;
}

interface ReceiptLineBackupRow {
  receipt_id: string;
  line_no: number;
  raw_text: string;
  name_normalized: string | null;
  brand: string | null;
  product_canonical: string | null;
  quantity: string | number | null;
  unit: string | null;
  unit_price: number | null;
  total_price: number;
  is_discount: boolean;
  category_hint: string | null;
  is_taxable: boolean | null;
  is_tax_deductible: boolean;
  taxonomy_version: number;
}

interface MerchantAliasBackupRow {
  receipt_merchant: string;
  bank_descriptor: string;
  confirmed_count: number;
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
    // row-security-ignore: Budget access verified above (lines 64-70). All queries filter by budget_id.
    const [
      accounts,
      categories,
      items,
      schedules,
      monthlyDates,
      weekdays,
      receiptRows,
      receiptLineRows,
      aliasRows,
    ] = await Promise.all([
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
      // row-security-ignore: Budget access verified above (lines 64-70), budget_id filter applied
      this.sqlClient<ItemRow[]>`
        SELECT * FROM items
        WHERE budget_id = ${budgetId}
        ORDER BY sort_order, name
      `,
      // row-security-ignore: JOINs through items table which has budget_id filter
      this.sqlClient<ScheduleRow[]>`
        SELECT s.* FROM schedules s
        INNER JOIN items i ON s.item_id = i.id
        WHERE i.budget_id = ${budgetId}
        ORDER BY s.item_id
      `,
      // row-security-ignore: JOINs through items table which has budget_id filter
      this.sqlClient<ScheduleMonthlyDateRow[]>`
        SELECT smd.* FROM schedule_monthly_dates smd
        INNER JOIN schedules s ON smd.schedule_id = s.id
        INNER JOIN items i ON s.item_id = i.id
        WHERE i.budget_id = ${budgetId}
        ORDER BY smd.schedule_id, smd.day_of_month
      `,
      // row-security-ignore: JOINs through items table which has budget_id filter
      this.sqlClient<ScheduleWeekdayRow[]>`
        SELECT sw.* FROM schedule_weekdays sw
        INNER JOIN schedules s ON sw.schedule_id = s.id
        INNER JOIN items i ON s.item_id = i.id
        WHERE i.budget_id = ${budgetId}
        ORDER BY sw.schedule_id, sw.day_of_week
      `,
      // Receipts + line items + learned aliases (receipt plan 1 section 6)
      // row-security-ignore: Budget access verified above, budget_id filter applied
      this.sqlClient<ReceiptBackupRow[]>`
        SELECT * FROM receipts
        WHERE budget_id = ${budgetId}
        ORDER BY created_at
      `,
      // row-security-ignore: Budget access verified above, budget_id filter applied
      this.sqlClient<ReceiptLineBackupRow[]>`
        SELECT * FROM receipt_line_items
        WHERE budget_id = ${budgetId}
        ORDER BY receipt_id, line_no
      `,
      // row-security-ignore: Budget access verified above, budget_id filter applied
      this.sqlClient<MerchantAliasBackupRow[]>`
        SELECT * FROM merchant_aliases
        WHERE budget_id = ${budgetId}
        ORDER BY receipt_merchant, bank_descriptor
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
    // row-security-ignore: Iterating schedules already fetched with budget_id filter via items JOIN (lines 97-101)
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
          console.warn(
            `Skipping one-time schedule ${schedule.id}: invalid one_time_date`,
          );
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
        const begDate = schedule.start_date
          ? this.normalizeDateToNoonUTC(schedule.start_date)
          : null;
        if (!dys || dys.length === 0 || !begDate) {
          console.warn(
            `Skipping weekly schedule ${schedule.id}: missing dys or beg`,
          );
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
            ? this.normalizeDateToNoonUTC(schedule.end_date)
                ?.toISOString()
                .split('T')[0]
            : undefined,
        };
      } else {
        // Monthly recurring schedule (default)
        const dts = monthlyDatesMap.get(schedule.id);
        const begDate = schedule.start_date
          ? this.normalizeDateToNoonUTC(schedule.start_date)
          : null;
        if (!dts || dts.length === 0 || !begDate) {
          console.warn(
            `Skipping monthly schedule ${schedule.id}: missing dts or beg`,
          );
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
            ? this.normalizeDateToNoonUTC(schedule.end_date)
                ?.toISOString()
                .split('T')[0]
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
        icn: a.icon_name || '',
        typ: (a.type === 2 ? 'savings' : 'checking') as 'checking' | 'savings',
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
      // Receipts (receipt plan 1 section 6): parsed data, line items, and
      // image references. The backup format is name-based, so event
      // attachments cannot survive restore and are not exported; paidFrom
      // is exported as the account NAME and remapped on restore.
      ...(receiptRows.length > 0 && {
        receipts: receiptRows.map((r) => {
          const paidFromAccount = r.paid_from_account_id
            ? accounts.find((a) => a.id === r.paid_from_account_id)?.name
            : undefined;
          const receiptDate = r.receipt_date
            ? this.normalizeDateToNoonUTC(r.receipt_date)
            : null;
          const lines = receiptLineRows
            .filter((l) => l.receipt_id === r.id)
            .map((l) => ({
              line: l.line_no,
              raw: l.raw_text,
              nm: l.name_normalized ?? undefined,
              brand: l.brand ?? undefined,
              prod: l.product_canonical ?? undefined,
              qty: l.quantity !== null ? Number(l.quantity) : undefined,
              unit: l.unit ?? undefined,
              unitPrice: l.unit_price ?? undefined,
              tot: l.total_price,
              disc: l.is_discount,
              catHint: l.category_hint ?? undefined,
              taxable: l.is_taxable,
              ded: l.is_tax_deductible,
              taxonomyVer: l.taxonomy_version,
            }));
          return {
            pst: r.parse_status.trim() as 'P' | 'C' | 'F' | 'H',
            mer: r.merchant_raw ?? undefined,
            merN: r.merchant_normalized ?? undefined,
            addr: r.store_address_raw ?? undefined,
            city: r.store_city ?? undefined,
            state: r.store_state ?? undefined,
            postal: r.store_postal ?? undefined,
            country: r.store_country?.trim() ?? undefined,
            dt: receiptDate
              ? receiptDate.toISOString().split('T')[0]
              : undefined,
            sub: r.subtotal_amount ?? undefined,
            tax: r.tax_amount ?? undefined,
            tip: r.tip_amount ?? undefined,
            tot: r.total_amount ?? undefined,
            cur: r.currency.trim(),
            // Image paths are NOT exported. Restore is data-only for images
            // (it nulls img/thumb), and there is no image-copy-on-restore
            // feature - copying objects on restore is expensive and ripe for
            // abuse - so the paths would only be dead, never-read data in the
            // backup. (The schema keeps img/thumb optional so old backups still
            // parse; restore ignores them.)
            phash: r.image_phash ?? undefined,
            sha: r.image_sha256 ?? undefined,
            model: r.parse_model ?? undefined,
            conf:
              r.parse_confidence !== null
                ? Number(r.parse_confidence)
                : undefined,
            corrected: r.user_corrected,
            fp: r.fingerprint ?? undefined,
            paidFromAccount,
            ...(lines.length > 0 && { lines }),
          };
        }),
      }),
      ...(aliasRows.length > 0 && {
        merchantAliases: aliasRows.map((a) => ({
          mer: a.receipt_merchant,
          bank: a.bank_descriptor,
          cnt: a.confirmed_count,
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
    /** Plaid account IDs to link to accounts by position (index matches account order) */
    plaidAccountIds?: (string | undefined)[],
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

    return this.executeInTransaction(async () => {
      // Create repositories with transaction context
      // eventQueue ensures SSE events are only sent after transaction commits
      const txOptions = {
        transactionClient: this.transactionClient,
        correlationId: this.correlationId,
        firebaseUid: this.firebaseUid,
        eventQueue: this.eventQueue,
      };

      // Budget repository sends events (for budgets grid to show new budget)
      const budgetRepo = createBudgetRepository(txOptions);

      // Suppress events for accounts, categories, and items during bulk restore
      // Frontend will fetch these when user selects the budget
      const suppressedOptions = { ...txOptions, suppressEvents: true };
      const accountRepo = createAccountRepository(suppressedOptions);
      const categoryRepo = createCategoryRepository(suppressedOptions);
      const itemRepo = createItemRepository(suppressedOptions);

      // Extract budget data with optional theme/icon set IDs (added post-validation)
      const budgetData = validatedData.budget as typeof validatedData.budget & {
        thmId?: string;
        icnSetId?: string;
      };

      // Validate theme exists and user has access (skip silently if not)
      let validThmId: string | undefined;
      if (budgetData.thmId) {
        // toctou-ignore: Non-critical validation - if theme becomes inaccessible after check, budget creates without theme (safe degradation)
        // row-security-ignore: Read-only existence check for public or user-owned themes; no RLS needed for validation
        const [themeExists] = await this.sqlClient<[{ exists: boolean }]>`
          SELECT EXISTS(
            SELECT 1 FROM user_themes
            WHERE id = ${budgetData.thmId}::uuid
              AND (user_id = ${userId}::uuid OR is_public = TRUE)
          ) as exists
        `;
        if (themeExists?.exists) {
          validThmId = budgetData.thmId;
        } else {
          console.warn(
            `[RESTORE] Theme ${budgetData.thmId} not found or not accessible - skipping theme assignment`,
          );
        }
      }

      // Validate icon set exists and user has access (skip silently if not)
      let validIcnSetId: string | undefined;
      if (budgetData.icnSetId) {
        // toctou-ignore: Non-critical validation - if icon set becomes inaccessible after check, budget creates without it (safe degradation)
        // row-security-ignore: Read-only existence check for public or user-owned icon sets; no RLS needed for validation
        const [iconSetExists] = await this.sqlClient<[{ exists: boolean }]>`
          SELECT EXISTS(
            SELECT 1 FROM icon_sets
            WHERE id = ${budgetData.icnSetId}::uuid
              AND (creator_id = ${userId}::uuid OR is_public = TRUE)
          ) as exists
        `;
        if (iconSetExists?.exists) {
          validIcnSetId = budgetData.icnSetId;
        } else {
          console.warn(
            `[RESTORE] Icon set ${budgetData.icnSetId} not found or not accessible - skipping icon set assignment`,
          );
        }
      }

      // Create the budget (sort order automatically managed by database trigger)
      const budget = await budgetRepo.create(userId, {
        nm: newBudgetName,
        cur: budgetData.cur,
        ...(validThmId && { thmId: validThmId }),
        ...(validIcnSetId && { icnSetId: validIcnSetId }),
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
        const plaidAccountId = plaidAccountIds?.[i];
        const account = await accountRepo.create(userId, {
          bgt: budgetId,
          nm: accountData.nm,
          des: accountData.des || '',
          bal: accountData.bal || 0,
          icn: accountData.icn || '',
          sort: 100 + i,
          typ: accountData.typ || 'checking',
          plaidAccountId,
        });

        if (account && account.id) {
          accountIdMap[accountData.nm] = account.id;
          actualAccountCount++;
          console.log(
            `[RESTORE] Created account "${accountData.nm}" with ID: ${account.id}${plaidAccountId ? ` (plaid: ${plaidAccountId})` : ''}`,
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
      const startDate = DateUtils.toDateAtNoon(
        scheduleStartDate ? new Date(scheduleStartDate) : new Date(),
      );
      let itemCount = 0;
      const usedItemNames = new Map<string, number>();

      for (
        let itemIndex = 0;
        itemIndex < validatedData.items.length;
        itemIndex++
      ) {
        const itemData = validatedData.items[itemIndex];

        // Deduplicate item names (AI may generate duplicates like two "Monthly Salary")
        const nameKey = itemData.nm.toLowerCase();
        const nameCount = usedItemNames.get(nameKey) || 0;
        usedItemNames.set(nameKey, nameCount + 1);
        if (nameCount > 0) {
          itemData.nm = `${itemData.nm} ${nameCount + 1}`;
        }
        // Items use act/cat as names - look up IDs from the maps
        let accountId = accountIdMap[itemData.act];
        let categoryId = categoryIdMap[itemData.cat];
        let transferToAccountId = itemData.xfr
          ? accountIdMap[itemData.xfr]
          : undefined;

        // Auto-create missing account if needed
        if (!accountId && itemData.act) {
          const account = await accountRepo.create(userId, {
            bgt: budgetId,
            nm: itemData.act,
            des: 'Auto-created from item',
            bal: 0,
            icn: 'wallet-outline',
            sort: 100 + Object.keys(accountIdMap).length,
            typ: 'checking',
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
            // One-time schedules (rep: false) - skip if before selected start date
            if (sch.rep === false) {
              if (scheduleStartDate && sch.on) {
                const oneTimeDate = DateUtils.toDateAtNoon(sch.on);
                if (oneTimeDate < startDate) {
                  // Skip one-time schedules that are before the selected start date
                  continue;
                }
              }
              schedules.push({
                amt: sch.amt,
                rep: false,
                on: sch.on ? DateUtils.toDateAtNoon(sch.on) : undefined,
              });
              continue;
            }

            // Recurring schedules (rep: true) - need date correction
            const originalBeg = DateUtils.toDateAtNoon(
              sch.beg ? new Date(sch.beg) : new Date(),
            );
            const originalEnd = sch.end
              ? DateUtils.toDateAtNoon(sch.end)
              : undefined;

            // Skip recurring schedules that have already ended (end date before start date)
            if (
              scheduleStartDate &&
              sch.hasEnd &&
              originalEnd &&
              originalEnd < startDate
            ) {
              continue;
            }

            // Determine which date to use as the base:
            // - If scheduleStartDate is provided (manual restore), use it for all items
            // - If not provided (AI budget), use each schedule's existing beg date
            const baseDate = scheduleStartDate ? startDate : originalBeg;
            const baseDateString = DateUtils.toDateAtNoon(baseDate)
              .toISOString()
              .split('T')[0];

            // Create a properly typed schedule for correction
            const backupScheduleWithDate: ValidatedBackupSchedule =
              sch.weekly === true
                ? { ...sch, beg: baseDateString }
                : { ...sch, beg: baseDateString };

            // Apply date correction to align with weekly/monthly schedules
            // This ensures the start date falls on one of the recurring days/dates
            // Pass original beg date for quarterly/annual schedules to determine valid months
            const correctedSchedule = correctScheduleStartDate(
              backupScheduleWithDate,
              itemData.nm,
              sch.beg, // Original schedule start date for interval calculations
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
          plaidStreamId: itemData.pld,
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

      // Restore receipts + line items + merchant aliases (receipt plan 1
      // section 6). Receipts restore UNATTACHED: the name-based backup
      // format cannot preserve schedule/history identity. Images restore
      // by Storage reference; a missing object renders as the "image
      // unavailable" placeholder. paidFrom is remapped by account name.
      if (
        validatedData.receipts?.length ||
        validatedData.merchantAliases?.length
      ) {
        const receiptRepo = createReceiptRepository(suppressedOptions);

        for (const receiptData of validatedData.receipts ?? []) {
          const paidFrom = receiptData.paidFromAccount
            ? accountIdMap[receiptData.paidFromAccount]
            : undefined;
          const created = await receiptRepo.create(userId, budgetId, {
            pst: receiptData.pst,
            mer: receiptData.mer,
            merN: receiptData.merN,
            addr: receiptData.addr,
            city: receiptData.city,
            state: receiptData.state,
            postal: receiptData.postal,
            country: receiptData.country,
            dt: receiptData.dt,
            sub: receiptData.sub,
            tax: receiptData.tax,
            tip: receiptData.tip,
            tot: receiptData.tot,
            cur: receiptData.cur,
            // SECURITY: never persist the backup's image path. It is
            // attacker-controllable and was a cross-tenant injection vector (a
            // crafted receipts/{victimBudget}/{victimReceipt} path). The backup
            // carries no image bytes, so a restored receipt is legitimately
            // image-less; read/delete derive paths from the row's own ids and so
            // never touch a foreign object.
            img: undefined,
            thumb: undefined,
            phash: receiptData.phash,
            sha: receiptData.sha,
            model: receiptData.model,
            conf: receiptData.conf,
            corrected: receiptData.corrected,
            fp: receiptData.fp,
            paidFrom,
            // Fix C (migration 091): a restored/imported receipt is a recovered
            // RECORD, not an original capture, so it must never feed the shared
            // community price pool. Re-ingesting the same real purchase would
            // double-count (same user, another budget) or fabricate a distinct
            // contributor (a backup imported by another user), corrupting k>=20.
            // It still counts in this budget's personal price history.
            exempt: true,
          });
          if (created && receiptData.lines?.length) {
            await receiptRepo.insertLineItems(
              userId,
              budgetId,
              created.id,
              receiptData.lines,
            );
          }
        }

        if (validatedData.merchantAliases?.length) {
          await receiptRepo.insertMerchantAliases(
            userId,
            budgetId,
            validatedData.merchantAliases,
          );
        }
        console.log(
          `[RESTORE] Restored ${validatedData.receipts?.length ?? 0} receipts, ${validatedData.merchantAliases?.length ?? 0} merchant aliases`,
        );
      }

      return {
        budgetId,
        itemCount,
        accountCount: actualAccountCount,
        categoryCount: actualCategoryCount,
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
