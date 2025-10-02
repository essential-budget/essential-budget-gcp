import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireAuth } from '../middleware/auth';
import type { AuthenticatedUser } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import type {
  AccountBase,
  CategoryBase,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { createUserRepository, createBackupRepository } from '../repositories';
import { getRepositoryOptions } from '../utils/repository-helpers';
import type { Context } from 'hono';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser | DecodedIdToken;
};

const app = new Hono<{ Variables: Variables }>();

// Apply auth middleware to all routes
app.use('*', requireAuth);

// Helper function to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(
  firebaseUid: string,
  email: string | undefined,
  c: Context,
) {
  const options = getRepositoryOptions(c);
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

/**
 * GET /api/backup/export
 * Export all user data
 */
app.get('/export', async (c) => {
  const user = c.get('user');
  const firebaseUid = user.uid;

  try {
    console.log(`Starting data export for user ${firebaseUid}`);

    // Get or create PostgreSQL user
    const pgUser = await ensurePostgresUser(firebaseUid, user.email, c);
    const userId = pgUser.id;

    // Use repository for data access
    const options = getRepositoryOptions(c);
    const backupRepo = createBackupRepository(options);

    // Export all user data
    const exportData = await backupRepo.exportAllUserData(userId);

    // Log the export action (calculate counts from the export data)
    const details = `Exported budgets: ${exportData.budgets.length}, accounts: ${exportData.accounts.length}, categories: ${exportData.categories.length}, items: ${exportData.items.length}, history: ${exportData.history.length}, receipts: ${exportData.receipts.length}`;
    await backupRepo.logAuditEvent(
      userId,
      'data_export',
      'user_data',
      null,
      details,
    );

    // Return as JSON download
    c.header('Content-Type', 'application/json');
    c.header(
      'Content-Disposition',
      `attachment; filename="eb-app-backup-${userId}-${Date.now()}.json"`,
    );

    return c.json(exportData);
  } catch (error) {
    console.error('Error exporting data:', error);
    throw new HTTPException(500, {
      message: 'Failed to export data',
    });
  }
});

/**
 * POST /api/backup/import
 * Import user data from backup
 */
app.post('/import', async (c) => {
  const user = c.get('user');
  const firebaseUid = user.uid;

  try {
    const body = await c.req.json();
    const { data, options = {} } = body;

    if (!data || !data.version) {
      throw new HTTPException(400, {
        message: 'Invalid backup data format',
      });
    }

    // Get or create PostgreSQL user
    const pgUser = await ensurePostgresUser(firebaseUid, user.email, c);
    const userId = pgUser.id;

    const repositoryOptions = getRepositoryOptions(c);
    const backupRepo = createBackupRepository(repositoryOptions);

    console.log(
      `Starting data import for user ${userId} with options:`,
      options,
    );

    // Import all user data
    const results = await backupRepo.importAllUserData(userId, data, options);

    // Log the import action
    const details = `Imported data: budgets: ${results.budgets.imported}, accounts: ${results.accounts.imported}, categories: ${results.categories.imported}, items: ${results.items.imported}`;
    await backupRepo.logAuditEvent(
      userId,
      'data_import',
      'user_data',
      null,
      details,
    );

    return c.json({
      success: true,
      results,
      message: 'Data import completed',
    });
  } catch (error) {
    console.error('Error importing data:', error);
    throw new HTTPException(500, {
      message: `Failed to import data: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
});

/**
 * POST /api/backup/validate
 * Validate backup data before import
 */
app.post('/validate', async (c) => {
  try {
    const body = await c.req.json();
    const { data } = body;
    const errors = [];
    const warnings = [];

    // Check version compatibility
    if (data.version !== '1.0') {
      warnings.push(
        `Backup version ${data.version} may not be fully compatible`,
      );
    }

    // Validate required fields
    if (!data.user) {
      errors.push('Missing user data');
    }

    // Validate data structure
    const expectedFields = ['budgets', 'accounts', 'categories', 'items'];
    for (const field of expectedFields) {
      if (!data[field] || !Array.isArray(data[field])) {
        warnings.push(`Missing or invalid ${field} data`);
      }
    }

    // Check for data integrity
    if (data.budgets && data.accounts) {
      const budgetIds = new Set(data.budgets.map((b: { id: string }) => b.id));
      const orphanedAccounts = data.accounts.filter(
        (a: { budget_id?: string; budgetId?: string }) =>
          !budgetIds.has(a.budget_id || a.budgetId),
      );
      if (orphanedAccounts.length > 0) {
        warnings.push(
          `Found ${orphanedAccounts.length} accounts without matching budgets`,
        );
      }
    }

    return c.json({
      valid: errors.length === 0,
      errors,
      warnings,
      summary: {
        budgets: data.budgets?.length || 0,
        accounts: data.accounts?.length || 0,
        categories: data.categories?.length || 0,
        items: data.items?.length || 0,
        history: data.history?.length || 0,
        receipts: data.receipts?.length || 0,
      },
    });
  } catch (error) {
    console.error('Error validating backup:', error);
    return c.json({
      valid: false,
      errors: [
        'Failed to validate backup: ' +
          (error instanceof Error ? error.message : String(error)),
      ],
    });
  }
});

/**
 * GET /api/backup/budget/:budgetId
 * Export a specific budget with all its data
 */
app.get('/budget/:budgetId', async (c) => {
  const user = c.get('user');
  const firebaseUid = user.uid;
  const budgetId = c.req.param('budgetId');

  try {
    console.log(
      `Starting budget export for user ${firebaseUid}, budget ${budgetId}`,
    );

    // Get or create PostgreSQL user
    const pgUser = await ensurePostgresUser(firebaseUid, user.email, c);
    const userId = pgUser.id;

    // Use repository for data access
    const options = getRepositoryOptions(c);
    const backupRepo = createBackupRepository(options);

    // Export budget
    const backupData = await backupRepo.exportBudget(userId, budgetId);

    if (!backupData) {
      throw new HTTPException(404, {
        message: 'Budget not found',
      });
    }

    // Log the export action
    const details = `Exported budget: ${backupData.budget.nm} with ${backupData.accounts.length} accounts, ${backupData.categories.length} categories, ${backupData.items.length} items`;
    await backupRepo.logAuditEvent(
      userId,
      'budget_export',
      'budget',
      budgetId,
      details,
    );

    return c.json(backupData);
  } catch (error) {
    console.error('Error exporting budget:', error);
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(500, {
      message: 'Failed to export budget',
    });
  }
});

/**
 * POST /api/backup/budget
 * Import/restore a budget from backup
 */
app.post('/budget', async (c) => {
  const user = c.get('user');
  const firebaseUid = user.uid;

  try {
    const body = await c.req.json();
    const { data, newBudgetName, scheduleStartDate } = body;

    if (!data || !data.version) {
      throw new HTTPException(400, {
        message: 'Invalid backup data format',
      });
    }

    console.log(
      `Starting budget restore for user ${firebaseUid}, name: ${newBudgetName}`,
    );

    // Get or create PostgreSQL user
    const pgUser = await ensurePostgresUser(firebaseUid, user.email, c);
    const userId = pgUser.id;

    // Use repository for data access
    const options = getRepositoryOptions(c);
    const backupRepo = createBackupRepository(options);

    // Import budget
    const result = await backupRepo.importBudget(
      userId,
      data,
      newBudgetName,
      scheduleStartDate,
    );

    // Log the import action
    const details = `Imported budget: ${newBudgetName} with ${result.accountCount} accounts, ${result.categoryCount} categories, ${result.itemCount} items`;
    await backupRepo.logAuditEvent(
      userId,
      'budget_import',
      'budget',
      result.budgetId,
      details,
    );

    return c.json({
      success: true,
      budgetId: result.budgetId,
      itemCount: result.itemCount,
      newAccounts: data.accounts?.map((a: AccountBase) => a.nm) || [],
      newCategories: data.categories?.map((c: CategoryBase) => c.nm) || [],
    });
  } catch (error) {
    console.error('Error importing budget:', error);
    throw new HTTPException(500, {
      message: `Failed to import budget: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
});

/**
 * POST /api/backup/budget/validate
 * Validate budget backup data before import
 */
app.post('/budget/validate', async (c) => {
  try {
    const body = await c.req.json();
    const { data } = body;

    if (!data || !data.version) {
      return c.json({
        valid: false,
        version: '',
        itemCount: 0,
        accounts: [],
        categories: [],
        errors: ['Invalid backup format: missing version'],
      });
    }

    // Use the shared validation schema
    const { validateBackupData } = await import(
      '@my-eb-app/shared/schemas/backup/backup.schema'
    );
    const validationResult = validateBackupData(data);

    if (validationResult.success && validationResult.data) {
      return c.json({
        valid: true,
        itemCount: validationResult.data.items?.length || 0,
        accounts: validationResult.data.accounts || [],
        categories: validationResult.data.categories || [],
        budget: validationResult.data.budget,
        errors: undefined,
      });
    } else {
      return c.json({
        valid: false,
        itemCount: 0,
        accounts: [],
        categories: [],
        errors: validationResult.errors || ['Validation failed'],
      });
    }
  } catch (error) {
    console.error('Error validating budget backup:', error);
    return c.json({
      valid: false,
      version: '',
      itemCount: 0,
      accounts: [],
      categories: [],
      errors: [
        'Failed to validate backup: ' +
          (error instanceof Error ? error.message : String(error)),
      ],
    });
  }
});

export default app;
