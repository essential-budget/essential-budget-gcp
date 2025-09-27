import { format } from 'date-fns';
import { saveFile } from '../utils/fileSaver';
import {
  Budget,
  Account,
  Category,
  Item,
  Schedule,
} from '../features/budget-tracker/types';
import { BackupSchema } from '@my-eb-app/shared/schemas';
import type { Backup, ScheduleBase } from '@my-eb-app/shared/schemas';
import { DateUtils } from '@/core/utils/DateUtils';
import {
  Timestamp,
  writeBatch,
  WriteBatch,
  doc,
  collection,
  Firestore,
  serverTimestamp,
  getDoc,
  getDocs,
  query,
  where,
  setDoc,
} from 'firebase/firestore';

// Helper function to correct schedule start dates
function correctScheduleStartDate(schedule: ScheduleBase): ScheduleBase {
  if (!schedule.rep || !schedule.beg) {
    return schedule;
  }

  const startDate = typeof schedule.beg === 'string'
    ? DateUtils.toDateAtNoonUTC(schedule.beg)
    : schedule.beg;

  if (schedule.weekly && schedule.dys && schedule.dys.length > 0) {
    // For weekly schedules, align to the correct day of week
    const targetDay = schedule.dys[0]; // Use first day in array
    const currentDay = startDate.getDay();
    const daysToAdd = (targetDay - currentDay + 7) % 7;

    if (daysToAdd > 0) {
      const correctedDate = new Date(startDate);
      correctedDate.setDate(startDate.getDate() + daysToAdd);
      return {
        ...schedule,
        beg: correctedDate
      };
    }
  }

  return schedule;
}

export interface BackupOptions {
  budgetId: string;
  includeAccountBalances: boolean;
  selectedItemIds?: string[];
}

export interface RestoreOptions {
  targetType: 'new';
  newBudgetName: string;
  scheduleStartDate: Date;
}

export interface RestoreResult {
  success: boolean;
  budgetId: string;
  itemCount: number;
  newAccounts: string[];
  newCategories: string[];
  errors?: string[];
}

export interface ValidationResult {
  valid: boolean;
  version: string;
  itemCount: number;
  accounts: BackupAccount[];
  categories: BackupCategory[];
  budget?: BackupBudget;
  errors?: string[];
}

export interface BackupData {
  version: string;
  backupDate: string;
  backupType: 'partial' | 'complete';
  budget: BackupBudget;
  accounts: BackupAccount[];
  categories: BackupCategory[];
  items: BackupItem[];
}

export interface BackupBudget {
  nm: string;
  cur: string;
  sort?: number;
  // AI-generated budget indicator (exists for both copy prompt and integrated AI)
  ai?: boolean;
  // Integrated AI indicator (only exists for integrated AI, not copy prompt)
  int?: boolean;
}

export interface BackupAccount {
  nm: string;
  des?: string;
  bal?: number;
  clr?: string;
  bg?: string;
  icn?: string;
  sort: number;
}

export interface BackupCategory {
  typ: 'I' | 'E';
  nm: string;
  des?: string;
  icn?: string;
  clr?: string;
  bg?: string;
  sort?: number;
  par?: string;
}

export interface BackupItem {
  nm: string;
  des?: string;
  bnk?: string;
  act?: string;  // account ID
  cat?: string;  // category ID
  auto: boolean;
  trk: boolean;
  sort: number;
  del?: number[];
  res?: number[];
  txHsh?: { h: string; d: Date }[];
  sch?: BackupSchedule[];
}

export interface BackupSchedule {
  amt: number;
  rep: boolean;
  weekly: boolean;
  hasEnd: boolean;
  evy?: number;
  on?: Date;
  dts?: number[];
  beg?: Date;
  end?: Date;
  dys?: number[];
}

export class BackupRestoreService {
  constructor(
    private firestore: Firestore,
    private userId: string,
  ) {}

  private removeUndefined<T extends Record<string, any>>(obj: T): T {
    const result = {} as T;
    for (const key in obj) {
      if (obj[key] !== undefined) {
        result[key] = obj[key];
      }
    }
    return result;
  }

  async createBackup(options: BackupOptions): Promise<void> {
    const { budgetId, includeAccountBalances, selectedItemIds } = options;

    // Direct Firestore queries with correct nested paths
    const budgetDoc = await getDoc(
      doc(this.firestore, 'users', this.userId, 'budgets', budgetId),
    );
    if (!budgetDoc.exists()) {
      throw new Error('Budget not found');
    }
    const budget = { id: budgetDoc.id, ...budgetDoc.data() } as Budget;

    const accountsSnapshot = await getDocs(
      collection(
        this.firestore,
        'users',
        this.userId,
        'budgets',
        budgetId,
        'accounts',
      ),
    );
    const accounts = accountsSnapshot.docs.map(
      (doc) => ({ id: doc.id, ...doc.data() }) as Account,
    );

    const categoriesSnapshot = await getDocs(
      collection(
        this.firestore,
        'users',
        this.userId,
        'budgets',
        budgetId,
        'categories',
      ),
    );
    const categories = categoriesSnapshot.docs.map(
      (doc) => ({ id: doc.id, ...doc.data() }) as Category,
    );

    const itemsSnapshot = await getDocs(
      collection(
        this.firestore,
        'users',
        this.userId,
        'budgets',
        budgetId,
        'items',
      ),
    );
    let items = itemsSnapshot.docs.map(
      (doc) => ({ id: doc.id, ...doc.data() }) as Item,
    );

    if (selectedItemIds) {
      items = items.filter((item) => selectedItemIds.includes(item.id));
    }

    // Get only the accounts and categories referenced by the selected items
    const referencedAccounts = this.getReferencedAccounts(
      accounts,
      items,
      includeAccountBalances,
    );
    const referencedCategories = this.getReferencedCategories(
      categories,
      items,
    );

    // Create a map for quick lookup
    const accountMap = new Map(referencedAccounts.map((a) => [a.nm, a]));
    const categoryMap = new Map(referencedCategories.map((c) => [c.nm, c]));

    // Filter out items that don't have their account/category in the backup
    const validItems = items.filter((item) => {
      const account = accounts.find((a) => a.id === item.act);
      const category = categories.find((c) => c.id === item.cat);
      return (
        account &&
        category &&
        accountMap.has(account.nm) &&
        categoryMap.has(category.nm)
      );
    });

    const backupData: BackupData = {
      version: '1.0',
      backupDate: DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
      backupType: selectedItemIds ? 'partial' : 'complete',
      budget: this.sanitizeBudget(budget),
      accounts: referencedAccounts,
      categories: referencedCategories,
      items: validItems.map((item) =>
        this.sanitizeItem(item, accounts, categories),
      ),
    };

    const json = JSON.stringify(backupData, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const fileName = this.generateBackupFileName(
      budget.nm,
      backupData.backupType,
    );

    await saveFile(blob, fileName, 'application/json');
  }

  async validateBackupFile(file: File): Promise<ValidationResult> {
    try {
      const text = await file.text();
      let parsedData: any;

      // First check if it's valid JSON
      try {
        parsedData = JSON.parse(text);
      } catch (jsonError: any) {
        return {
          valid: false,
          version: '',
          itemCount: 0,
          accounts: [],
          categories: [],
          errors: [`Invalid JSON format: ${jsonError.message}`],
        };
      }

      // Now validate with Zod schema
      const validationResult = BackupSchema.safeParse(parsedData);

      if (validationResult.success && validationResult.data) {
        const data = validationResult.data;
        return {
          valid: true,
          version: data.version,
          itemCount: data.items.length,
          accounts: data.accounts,
          categories: data.categories,
          budget: data.budget,
          errors: undefined,
        };
      } else {
        return {
          valid: false,
          version: parsedData.version || '',
          itemCount: 0,
          accounts: [],
          categories: [],
          errors: validationResult.error ? [validationResult.error.message] : ['Unknown validation error'],
        };
      }
    } catch (error: any) {
      return {
        valid: false,
        version: '',
        itemCount: 0,
        accounts: [],
        categories: [],
        errors: [`Validation failed: ${error.message}`],
      };
    }
  }

  async restoreBackup(
    file: File,
    options: RestoreOptions,
  ): Promise<RestoreResult> {
    try {
      const text = await file.text();
      const validation = await this.validateBackupFile(file);

      if (!validation.valid) {
        return {
          success: false,
          budgetId: '',
          itemCount: 0,
          newAccounts: [],
          newCategories: [],
          errors: validation.errors,
        };
      }

      // Parse again and use validated data
      const parsedData = JSON.parse(text);
      const validatedResult = BackupSchema.safeParse(parsedData);

      if (!validatedResult.success || !validatedResult.data) {
        return {
          success: false,
          budgetId: '',
          itemCount: 0,
          newAccounts: [],
          newCategories: [],
          errors: validatedResult.error ? [validatedResult.error.message] : ['Validation failed'],
        };
      }

      // Use the validated and typed data
      const backupData = validatedResult.data as BackupData;
      return await this.executeRestore(backupData, options);
    } catch (error: any) {
      return {
        success: false,
        budgetId: '',
        itemCount: 0,
        newAccounts: [],
        newCategories: [],
        errors: [error.message],
      };
    }
  }

  async executeRestore(
    data: BackupData,
    options: RestoreOptions,
  ): Promise<RestoreResult> {
    const { newBudgetName, scheduleStartDate } = options;

    const accountIdMap: Record<string, string> = {};
    const categoryIdMap: Record<string, string> = {};
    const newAccounts: string[] = [];
    const newCategories: string[] = [];

    // EVERYTHING goes in a single batch - including the budget
    console.log('Starting atomic restore');
    console.log('User ID for restore:', this.userId);
    const batch = writeBatch(this.firestore);

    // Generate budget ID upfront using direct Firestore
    const budgetId = doc(
      collection(this.firestore, 'users', this.userId, 'budgets'),
    ).id;
    console.log('Generated budget ID:', budgetId);
    console.log('Batch created, nothing committed yet');

    // Create budget object but don't save it yet
    // Important: provide ALL fields to avoid any queries in the repository
    const newBudget: Budget = {
      id: budgetId,
      nm: newBudgetName,
      cur: data.budget.cur,
      sort: data.budget.sort || 999, // Provide sort to avoid repository querying budgets
      usr: this.userId,
      // Include AI fields if present in the backup data
      ...(data.budget.ai && { ai: data.budget.ai }),
      ...(data.budget.int && { int: data.budget.int }),
    };

    // Add budget to batch using direct Firestore operations
    // This bypasses any service methods that might trigger side effects
    console.log('[BackupRestore] Creating budget with:', {
      name: newBudget.nm,
      budgetId,
      userId: this.userId,
      path: `users/${this.userId}/budgets/${budgetId}`,
    });
    const budgetRef = doc(
      this.firestore,
      'users',
      this.userId,
      'budgets',
      budgetId,
    );
    const budgetData = this.removeUndefined({
      nm: newBudget.nm,
      cur: newBudget.cur,
      sort: newBudget.sort,
      usr: newBudget.usr,
      x: false, // Required for budget to appear in list (FirestoreBudgetRepository filters by x == false)
      // Include AI fields if present
      ...(newBudget.ai && { ai: newBudget.ai }),
      ...(newBudget.int && { int: newBudget.int }),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    console.log('[BackupRestore] Budget data being written:', budgetData);
    batch.set(budgetRef, budgetData);
    console.log('[BackupRestore] Budget added to batch successfully');

    // Create accounts and add to batch
    for (const account of data.accounts) {
      const accountId = doc(
        collection(
          this.firestore,
          'users',
          this.userId,
          'budgets',
          budgetId,
          'accounts',
        ),
      ).id;
      const newAccount: Account = {
        id: accountId,
        bgt: budgetId,
        nm: account.nm,
        des: account.des || '',
        bal: account.bal || 0,
        clr: account.clr || '',
        bg: account.bg || '',
        icn: account.icn || '',
        sort: account.sort || 0,
      };

      accountIdMap[account.nm] = accountId;
      newAccounts.push(account.nm);
      console.log(
        `Adding account "${account.nm}" to batch for budget ${budgetId}`,
      );
      const accountRef = doc(
        this.firestore,
        'users',
        this.userId,
        'budgets',
        budgetId,
        'accounts',
        accountId,
      );
      const accountData = this.removeUndefined({
        bgt: newAccount.bgt,
        nm: newAccount.nm,
        des: newAccount.des,
        bal: newAccount.bal,
        clr: newAccount.clr,
        bg: newAccount.bg,
        icn: newAccount.icn,
        sort: newAccount.sort,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(accountRef, accountData);
    }

    // Create categories and add to batch
    // First, create all categories and build the ID map
    for (const category of data.categories) {
      const categoryId = doc(
        collection(
          this.firestore,
          'users',
          this.userId,
          'budgets',
          budgetId,
          'categories',
        ),
      ).id;
      categoryIdMap[category.nm] = categoryId;
      newCategories.push(category.nm);
    }

    // Now add categories to batch with proper parent ID references
    for (const category of data.categories) {
      const categoryId = categoryIdMap[category.nm];

      // Convert parent name to parent ID if it exists
      let parentId: string | undefined = undefined;
      if (category.par) {
        parentId = categoryIdMap[category.par];
        if (!parentId) {
          console.error(
            `Parent category "${category.par}" not found for category "${category.nm}"`,
          );
        }
      }

      const newCategory: Category = {
        id: categoryId,
        bgt: budgetId,
        typ: category.typ,
        nm: category.nm,
        des: category.des || '',
        icn: category.icn || '',
        clr: category.clr || '',
        bg: category.bg || '',
        sort: category.sort || 0,
        par: parentId, // Use the parent ID, not the parent name
      };

      console.log(
        `Adding category "${category.nm}" to batch for budget ${budgetId}${parentId ? ` with parent ID ${parentId}` : ''}`,
      );
      const categoryRef = doc(
        this.firestore,
        'users',
        this.userId,
        'budgets',
        budgetId,
        'categories',
        categoryId,
      );
      const categoryData = this.removeUndefined({
        bgt: newCategory.bgt,
        typ: newCategory.typ,
        nm: newCategory.nm,
        des: newCategory.des,
        icn: newCategory.icn,
        clr: newCategory.clr,
        bg: newCategory.bg,
        sort: newCategory.sort,
        par: newCategory.par,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(categoryRef, categoryData);
    }

    // Create items and add to batch
    let itemCount = 0;
    const itemErrors: string[] = [];

    for (const backupItem of data.items) {
      try {
        const accountId = backupItem.act ? accountIdMap[backupItem.act] : undefined;
        const categoryId = backupItem.cat ? categoryIdMap[backupItem.cat] : undefined;

        if (!accountId || !categoryId) {
          console.error(`Missing mapping for item: ${backupItem.nm}`, {
            accountName: backupItem.act || 'Unknown Account',
            categoryName: backupItem.cat || 'Unknown Category',
            accountIdMap,
            categoryIdMap,
          });
          itemErrors.push(`Failed to map item: ${backupItem.nm}`);
          continue;
        }

        let schedules: Schedule[] = [];
        if (backupItem.sch) {
          const todayDateString = DateUtils.toDateAtNoonUTC(scheduleStartDate)
            .toISOString()
            .split('T')[0];

          const firstSchedule = backupItem.sch[0];
          const backupScheduleWithDate: ScheduleBase = {
            amt: firstSchedule.amt,
            rep: firstSchedule.rep || false,
            weekly: firstSchedule.weekly || false,
            hasEnd: firstSchedule.hasEnd || false,
            evy: firstSchedule.evy,
            on: firstSchedule.on,
            dts: firstSchedule.dts,
            beg: DateUtils.toDateAtNoonUTC(todayDateString),
            end: firstSchedule.end,
            dys: firstSchedule.dys,
          };

          console.log(
            `Item "${backupItem.nm}": Setting start date to ${todayDateString} (${scheduleStartDate.toLocaleDateString('en-US', { weekday: 'long' })})`,
          );
          const firstSchedule2 = backupItem.sch[0];
          if (firstSchedule2.weekly && firstSchedule2.dys) {
            console.log(
              `  Weekly schedule on days: ${firstSchedule2.dys.join(', ')}`,
            );
          }
          if (!firstSchedule2.weekly && firstSchedule2.dts) {
            console.log(
              `  Monthly schedule on dates: ${firstSchedule2.dts.join(', ')}`,
            );
          }

          // Apply date correction to align with weekly/monthly schedules
          const correctedSchedule = correctScheduleStartDate(
            backupScheduleWithDate,
          );

          if (
            correctedSchedule.beg &&
            correctedSchedule.beg.toISOString().split('T')[0] !== todayDateString
          ) {
            const correctedDate = DateUtils.toDateAtNoonUTC(
              correctedSchedule.beg,
            );
            console.log(
              `  Corrected to: ${correctedSchedule.beg} (${correctedDate.toLocaleDateString('en-US', { weekday: 'long' })})`,
            );
          }

          // Now create the Schedule object with the corrected date
          const schedule: Schedule = {
            amt: correctedSchedule.amt,
          };

          if (correctedSchedule.rep !== undefined)
            schedule.rep = correctedSchedule.rep;
          if (correctedSchedule.weekly !== undefined)
            schedule.weekly = correctedSchedule.weekly;
          if (correctedSchedule.evy !== undefined)
            schedule.evy = correctedSchedule.evy;
          if (correctedSchedule.on)
            schedule.on = correctedSchedule.on instanceof Date ? correctedSchedule.on : new Date(correctedSchedule.on);
          if (correctedSchedule.dts) schedule.dts = correctedSchedule.dts;
          if (correctedSchedule.beg) {
            // Use the corrected begin date
            schedule.beg = correctedSchedule.beg instanceof Date ? correctedSchedule.beg : new Date(correctedSchedule.beg);
          }
          if (correctedSchedule.hasEnd !== undefined)
            schedule.hasEnd = correctedSchedule.hasEnd;
          if (correctedSchedule.end) {
            // Parse dates at noon UTC to avoid timezone issues
            const originalEnd = DateUtils.toDateAtNoonUTC(
              correctedSchedule.end,
            );
            const correctedBeg = DateUtils.toDateAtNoonUTC(
              correctedSchedule.beg || scheduleStartDate,
            );
            const originalBeg = DateUtils.toDateAtNoonUTC(
              backupItem.sch[0].beg ||
                DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
            );
            const duration = originalEnd.getTime() - originalBeg.getTime();
            const newEnd = DateUtils.toDateAtNoonUTC(
              new Date(correctedBeg.getTime() + duration),
            );
            schedule.end = newEnd;
          }
          if (correctedSchedule.dys) schedule.dys = correctedSchedule.dys;

          schedules = [schedule];
        }

        const itemId = doc(
          collection(
            this.firestore,
            'users',
            this.userId,
            'budgets',
            budgetId,
            'items',
          ),
        ).id;
        const newItem: Item = {
          id: itemId,
          nm: backupItem.nm,
          des: backupItem.des || '',
          bnk: backupItem.bnk,
          act: accountId,
          cat: categoryId,
          auto: backupItem.auto,
          trk: backupItem.trk,
          sort: backupItem.sort,
          bgt: budgetId,
          sch: schedules,
          del: [],
          res: [],
          // Add placeholders for required references
          account: {} as Account,
          category: {} as Category,
        };

        console.log(
          `Adding item "${backupItem.nm}" to batch for budget ${budgetId}`,
        );
        const itemRef = doc(
          this.firestore,
          'users',
          this.userId,
          'budgets',
          budgetId,
          'items',
          itemId,
        );
        const itemData = this.removeUndefined({
          bgt: newItem.bgt,
          nm: newItem.nm,
          des: newItem.des,
          bnk: newItem.bnk,
          act: newItem.act,
          cat: newItem.cat,
          auto: newItem.auto,
          trk: newItem.trk,
          sort: newItem.sort,
          sch: newItem.sch,
          del: newItem.del,
          res: newItem.res,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(itemRef, itemData);
        itemCount++;
      } catch (error: any) {
        itemErrors.push(
          `Error preparing item ${backupItem.nm}: ${error.message}`,
        );
      }
    }

    console.log(`[BackupRestore] Prepared ${itemCount} items, committing batch...`);
    console.log(`[BackupRestore] Batch contains:`, {
      budget: budgetId,
      accounts: newAccounts.length,
      categories: newCategories.length,
      items: itemCount,
    });

    // Commit EVERYTHING in a single atomic operation
    try {
      await batch.commit();
      console.log('[BackupRestore] ✅ Successfully committed all entities to Firestore');
      console.log(`[BackupRestore] Budget ${budgetId} should now be visible at path: users/${this.userId}/budgets/${budgetId}`);
    } catch (error: any) {
      console.error('[BackupRestore] ❌ Batch commit failed:', error);
      console.error('[BackupRestore] Error details:', {
        message: error.message,
        code: error.code,
        stack: error.stack,
      });
      throw new Error(`Failed to restore budget: ${error.message}`);
    }

    if (itemErrors.length > 0) {
      console.error('Item preparation errors:', itemErrors);
    }

    return {
      success: true,
      budgetId,
      itemCount,
      newAccounts,
      newCategories,
    };
  }

  private sanitizeBudget(budget: Budget): BackupBudget {
    return {
      nm: budget.nm,
      cur: budget.cur,
      sort: budget.sort,
      // Include AI fields if present
      ...(budget.ai && { ai: budget.ai }),
      ...(budget.int && { int: budget.int }),
    };
  }

  private sanitizeAccount(
    account: Account,
    includeBalance: boolean,
  ): BackupAccount {
    const sanitized: BackupAccount = {
      nm: account.nm,
      des: account.des,
      sort: account.sort,
    };

    if (includeBalance) {
      sanitized.bal = account.bal;
    }
    if (account.clr) sanitized.clr = account.clr;
    if (account.bg) sanitized.bg = account.bg;
    if (account.icn) sanitized.icn = account.icn;

    return sanitized;
  }

  private sanitizeCategory(
    category: Category,
    allCategories: Category[],
  ): BackupCategory {
    const sanitized: BackupCategory = {
      typ: category.typ,
      nm: category.nm,
    };

    if (category.des) sanitized.des = category.des;
    if (category.icn) sanitized.icn = category.icn;
    if (category.clr) sanitized.clr = category.clr;
    if (category.bg) sanitized.bg = category.bg;
    if (category.sort !== undefined) sanitized.sort = category.sort;

    // Convert parent Firebase ID to parent category name
    if (category.par) {
      const parentCategory = allCategories.find((c) => c.id === category.par);
      if (parentCategory) {
        sanitized.par = parentCategory.nm;
      }
    }

    return sanitized;
  }

  private sanitizeItem(
    item: Item,
    accounts: Account[],
    categories: Category[],
  ): BackupItem {
    const account = accounts.find((a) => a.id === item.act);
    const category = categories.find((c) => c.id === item.cat);

    if (!account || !category) {
      console.warn(`Item "${item.nm}" has missing references:`, {
        item,
        accountId: item.act,
        categoryId: item.cat,
        accountFound: !!account,
        categoryFound: !!category,
      });
    }

    const sanitized: BackupItem = {
      nm: item.nm,
      auto: item.auto,
      sort: item.sort,
      trk: item.trk || false,
    };

    if (item.des) sanitized.des = item.des;
    if (item.bnk) sanitized.bnk = item.bnk;
    if (item.act) sanitized.act = item.act;
    if (item.cat) sanitized.cat = item.cat;
    if (item.del) sanitized.del = item.del;
    if (item.res) sanitized.res = item.res;
    if (item.txHsh) sanitized.txHsh = item.txHsh;

    if (item.sch && item.sch.length > 0) {
      sanitized.sch = item.sch.map(schedule => this.sanitizeSchedule(schedule));
    }

    return sanitized;
  }

  private sanitizeSchedule(schedule: Schedule): BackupSchedule {
    const sanitized: BackupSchedule = {
      amt: schedule.amt,
      rep: schedule.rep || false,
      weekly: schedule.weekly || false,
      hasEnd: schedule.hasEnd || false,
    };

    if (schedule.evy !== undefined) sanitized.evy = schedule.evy;
    if (schedule.on) sanitized.on = schedule.on;
    if (schedule.dts) sanitized.dts = schedule.dts;
    if (schedule.beg) sanitized.beg = schedule.beg;
    if (schedule.end) sanitized.end = schedule.end;
    if (schedule.dys) sanitized.dys = schedule.dys;

    return sanitized;
  }

  private timestampToISO(timestamp: Date | Timestamp): string {
    if (timestamp instanceof Date) {
      return timestamp.toISOString();
    }
    return (timestamp as any).toDate().toISOString();
  }

  private isoToTimestamp(iso: string): Date {
    return DateUtils.toDateAtNoonUTC(iso);
  }

  private getReferencedAccounts(
    accounts: Account[],
    items: Item[],
    includeBalance: boolean,
  ): BackupAccount[] {
    const referencedIds = new Set(items.map((item) => item.act));
    return accounts
      .filter((account) => referencedIds.has(account.id))
      .map((account) => this.sanitizeAccount(account, includeBalance));
  }

  private getReferencedCategories(
    categories: Category[],
    items: Item[],
  ): BackupCategory[] {
    const referencedIds = new Set(items.map((item) => item.cat));
    const categoriesToInclude = new Set<string>();

    // Add directly referenced categories
    categories.forEach((category) => {
      if (referencedIds.has(category.id)) {
        categoriesToInclude.add(category.id);

        // Also add parent categories if they exist
        if (category.par) {
          categoriesToInclude.add(category.par);
        }
      }
    });

    // Include all categories that need to be in the backup
    return categories
      .filter((category) => categoriesToInclude.has(category.id))
      .map((category) => this.sanitizeCategory(category, categories));
  }

  private generateBackupFileName(budgetName: string, type: string): string {
    const date = format(DateUtils.toDateAtNoonUTC(new Date()), 'yyyy-MM-dd');
    const suffix = type === 'partial' ? 'partial' : 'backup';
    return `${budgetName.replace(/[^a-z0-9]/gi, '_')}_${suffix}_${date}.json`;
  }

  // This method is no longer needed - we create budget in the batch
  // private async createBudgetFromBackup(budget: BackupBudget, name: string): Promise<Budget> {

  private async createAccount(
    budgetId: string,
    account: BackupAccount,
  ): Promise<Account> {
    const accountId = doc(
      collection(
        this.firestore,
        'users',
        this.userId,
        'budgets',
        budgetId,
        'accounts',
      ),
    ).id;
    const newAccount: Account = {
      id: accountId,
      bgt: budgetId,
      nm: account.nm,
      des: account.des || '',
      bal: account.bal || 0,
      clr: account.clr || '',
      bg: account.bg || '',
      icn: account.icn || '',
      sort: account.sort || 0,
    };

    const accountData = this.removeUndefined({
      bgt: newAccount.bgt,
      nm: newAccount.nm,
      des: newAccount.des,
      bal: newAccount.bal,
      clr: newAccount.clr,
      bg: newAccount.bg,
      icn: newAccount.icn,
      sort: newAccount.sort,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(
      doc(
        this.firestore,
        'users',
        this.userId,
        'budgets',
        budgetId,
        'accounts',
        accountId,
      ),
      accountData,
    );
    return newAccount;
  }

  private async processAccountMappings(
    backupAccounts: BackupAccount[],
    existingAccounts: Account[],
    mappings: Record<string, string>,
    budgetId: string,
    newAccountsList: string[],
  ): Promise<Record<string, string>> {
    const idMap: Record<string, string> = {};

    for (const backupAccount of backupAccounts) {
      const mapping = mappings[backupAccount.nm];

      if (mapping === 'new') {
        const newAccount = await this.createAccount(budgetId, backupAccount);
        idMap[backupAccount.nm] = newAccount.id;
        newAccountsList.push(backupAccount.nm);
      } else {
        idMap[backupAccount.nm] = mapping;
      }
    }

    return idMap;
  }

  private async processCategoryMappings(
    backupCategories: BackupCategory[],
    existingCategories: Category[],
    mappings: Record<string, string>,
    budgetId: string,
    newCategoriesList: string[],
  ): Promise<Record<string, string>> {
    const idMap: Record<string, string> = {};

    // First pass: create/map all categories to get their IDs
    for (const backupCategory of backupCategories) {
      const mapping = mappings[backupCategory.nm];

      if (mapping === 'new') {
        // Generate ID but don't create yet
        const categoryId = doc(
          collection(
            this.firestore,
            'users',
            this.userId,
            'budgets',
            budgetId,
            'categories',
          ),
        ).id;
        idMap[backupCategory.nm] = categoryId;
        newCategoriesList.push(backupCategory.nm);
      } else {
        idMap[backupCategory.nm] = mapping;
      }
    }

    // Second pass: create new categories or update existing ones with proper parent IDs
    for (const backupCategory of backupCategories) {
      const mapping = mappings[backupCategory.nm];

      // Convert parent name to ID if exists
      let parentId: string | undefined = undefined;
      if (backupCategory.par) {
        parentId = idMap[backupCategory.par];
        if (!parentId) {
          console.error(
            `Parent category "${backupCategory.par}" not found for category "${backupCategory.nm}"`,
          );
        }
      }

      if (mapping === 'new') {
        const categoryId = idMap[backupCategory.nm];
        const newCategory: Category = {
          id: categoryId,
          bgt: budgetId,
          typ: backupCategory.typ,
          nm: backupCategory.nm,
          des: backupCategory.des || '',
          icn: backupCategory.icn || '',
          clr: backupCategory.clr || '',
          bg: backupCategory.bg || '',
          sort: backupCategory.sort || 0,
          par: parentId, // Use parent ID, not name
        };

        const categoryData = this.removeUndefined({
          bgt: newCategory.bgt,
          typ: newCategory.typ,
          nm: newCategory.nm,
          des: newCategory.des,
          icn: newCategory.icn,
          clr: newCategory.clr,
          bg: newCategory.bg,
          sort: newCategory.sort,
          par: newCategory.par,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await setDoc(
          doc(
            this.firestore,
            'users',
            this.userId,
            'budgets',
            budgetId,
            'categories',
            categoryId,
          ),
          categoryData,
        );
      } else {
        // Update existing category to match backup properties
        const categoryId = mapping;
        const updateData = this.removeUndefined({
          // Update visual properties from backup
          icn: backupCategory.icn || '',
          clr: backupCategory.clr || '',
          bg: backupCategory.bg || '',
          sort: backupCategory.sort || 0,
          par: parentId, // Update parent relationship
          des: backupCategory.des || '',
          updatedAt: serverTimestamp(),
        });

        console.log(
          `Updating existing category "${backupCategory.nm}" with properties from backup`,
        );
        await setDoc(
          doc(
            this.firestore,
            'users',
            this.userId,
            'budgets',
            budgetId,
            'categories',
            categoryId,
          ),
          updateData,
          { merge: true },
        );
      }
    }

    return idMap;
  }

  private async createItemFromBackup(
    backupItem: BackupItem,
    budgetId: string,
    accountIdMap: Record<string, string>,
    categoryIdMap: Record<string, string>,
    scheduleStartDate: Date,
  ): Promise<Item | null> {
    const accountId = accountIdMap[backupItem.act || ''];
    const categoryId = categoryIdMap[backupItem.cat || ''];

    if (!accountId || !categoryId) {
      console.error(`Missing mapping for item: ${backupItem.nm}`, {
        accountName: backupItem.act || 'Unknown Account',
        categoryName: backupItem.cat || 'Unknown Category',
        accountIdMap,
        categoryIdMap,
      });
      return null;
    }

    let schedules: Schedule[] = [];
    if (backupItem.sch) {
      const todayDateString = DateUtils.toDateAtNoonUTC(scheduleStartDate)
        .toISOString()
        .split('T')[0];

      const firstSchedule = backupItem.sch[0];
      const backupScheduleWithDate: ScheduleBase = {
        amt: firstSchedule.amt,
        rep: firstSchedule.rep || false,
        weekly: firstSchedule.weekly || false,
        hasEnd: firstSchedule.hasEnd || false,
        evy: firstSchedule.evy,
        on: firstSchedule.on,
        dts: firstSchedule.dts,
        beg: DateUtils.toDateAtNoonUTC(todayDateString),
        end: firstSchedule.end,
        dys: firstSchedule.dys,
      };

      // Apply date correction to align with weekly/monthly schedules
      const correctedSchedule = correctScheduleStartDate(
        backupScheduleWithDate,
      );

      // Now create the Schedule object with the corrected date
      const schedule: Schedule = {
        amt: correctedSchedule.amt,
      };

      if (correctedSchedule.rep !== undefined)
        schedule.rep = correctedSchedule.rep;
      if (correctedSchedule.weekly !== undefined)
        schedule.weekly = correctedSchedule.weekly;
      if (correctedSchedule.evy !== undefined)
        schedule.evy = correctedSchedule.evy;
      if (correctedSchedule.on)
        schedule.on = correctedSchedule.on instanceof Date ? correctedSchedule.on : new Date(correctedSchedule.on);
      if (correctedSchedule.dts) schedule.dts = correctedSchedule.dts;
      if (correctedSchedule.beg) {
        // Use the corrected begin date
        schedule.beg = correctedSchedule.beg instanceof Date ? correctedSchedule.beg : new Date(correctedSchedule.beg);
      }
      if (correctedSchedule.hasEnd !== undefined)
        schedule.hasEnd = correctedSchedule.hasEnd;
      if (correctedSchedule.end) {
        // Parse dates at noon UTC to avoid timezone issues
        const originalEnd = DateUtils.toDateAtNoonUTC(correctedSchedule.end);
        const correctedBeg = DateUtils.toDateAtNoonUTC(
          correctedSchedule.beg || scheduleStartDate,
        );
        const originalBeg = DateUtils.toDateAtNoonUTC(
          backupItem.sch[0].beg ||
            DateUtils.toDateAtNoonUTC(new Date()).toISOString(),
        );
        const duration = originalEnd.getTime() - originalBeg.getTime();
        const newEnd = DateUtils.toDateAtNoonUTC(
          new Date(correctedBeg.getTime() + duration),
        );
        schedule.end = newEnd;
      }
      if (correctedSchedule.dys) schedule.dys = correctedSchedule.dys;

      schedules = [schedule];
    }

    const newItem: Partial<Item> = {
      nm: backupItem.nm,
      des: backupItem.des,
      bnk: backupItem.bnk,
      act: accountId,
      cat: categoryId,
      auto: backupItem.auto,
      sort: backupItem.sort,
      bgt: budgetId,
      sch: schedules,
      del: [],
      res: [],
    };

    const itemId = doc(
      collection(
        this.firestore,
        'users',
        this.userId,
        'budgets',
        budgetId,
        'items',
      ),
    ).id;
    const fullItem: Item = {
      id: itemId,
      ...newItem,
      // Add placeholders for required references
      account: {} as Account,
      category: {} as Category,
    } as Item;

    const itemData = this.removeUndefined({
      bgt: fullItem.bgt,
      nm: fullItem.nm,
      des: fullItem.des,
      bnk: fullItem.bnk,
      act: fullItem.act,
      cat: fullItem.cat,
      auto: fullItem.auto,
      sort: fullItem.sort,
      sch: fullItem.sch,
      del: fullItem.del,
      res: fullItem.res,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await setDoc(
      doc(
        this.firestore,
        'users',
        this.userId,
        'budgets',
        budgetId,
        'items',
        itemId,
      ),
      itemData,
    );
    return fullItem;
  }
}
