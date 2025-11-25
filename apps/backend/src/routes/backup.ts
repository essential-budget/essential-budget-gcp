import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requireAuth } from '../middleware/auth';
import type { AuthenticatedUser } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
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

    console.log(
      `Starting budget restore for user ${firebaseUid}, name: ${newBudgetName}`,
    );

    // Get or create PostgreSQL user
    const pgUser = await ensurePostgresUser(firebaseUid, user.email, c);
    const userId = pgUser.id;

    // Use repository for data access
    const options = getRepositoryOptions(c);
    const backupRepo = createBackupRepository(options);

    // Import budget (validation happens in repository using Zod schema)
    const result = await backupRepo.importBudget(
      userId,
      data,
      newBudgetName,
      scheduleStartDate,
    );

    // Log the import action
    const iconDetails = result.customIconCount > 0 ? `, ${result.customIconCount} custom icons` : '';
    const details = `Imported budget: ${newBudgetName} with ${result.accountCount} accounts, ${result.categoryCount} categories, ${result.itemCount} items${iconDetails}`;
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
      accountCount: result.accountCount,
      categoryCount: result.categoryCount,
      customIconCount: result.customIconCount,
    });
  } catch (error) {
    console.error('Error importing budget:', error);

    // Check if this is a validation error with the errors array
    const isValidationError = error instanceof Error && 'validationErrors' in error;

    if (isValidationError) {
      const validationError = error as Error & { validationErrors?: string[] };
      return c.json(
        {
          success: false,
          error: 'Backup validation failed',
          validationErrors: validationError.validationErrors || [],
        },
        400
      );
    }

    throw new HTTPException(500, {
      message: `Failed to import budget: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
});

export default app;
