import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createBackupRepository } from '../repositories';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { requireBudgetAccess } from '../utils/access-control';
import { getAuthenticatedPgUser } from '../utils/user-helpers';

/** Export options: an optional flow selection for a partial backup. The 250
 * cap mirrors the per-budget flow limit. */
const ExportBackupRequestSchema = z.object({
  flowIds: z.array(z.uuid()).max(250).optional(),
});

// Type-safe Hono app
type Variables = {
  user: DecodedIdToken;
  pgUserId: string;
  budgetId: string;
};

const app = new Hono<{ Variables: Variables }>();

// Apply auth middleware to all routes
app.use('*', authMiddleware);

/**
 * POST /api/backup/budget/:budgetId/export
 * Export a specific budget with all its data. The body may carry a flow
 * selection for a partial backup; balances are never exported (D-001). POST
 * rather than GET because a full flow selection (up to 250 uuids) does not
 * fit reliably in a query string.
 */
app.post('/budget/:budgetId/export', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');

  try {
    const rawBody = await c.req.json().catch(() => ({}));
    const parsed = ExportBackupRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: 'Invalid export options',
      });
    }

    console.log(
      `Starting budget export for user ${pgUserId}, budget ${budgetId}`,
    );

    const options = getRepositoryOptions(c);

    // Use repository for data access
    const backupRepo = createBackupRepository(options);

    // Export budget (access already verified by requireBudgetAccess middleware)
    const backupData = await backupRepo.exportBudget(
      pgUserId,
      budgetId,
      parsed.data.flowIds,
    );

    if (!backupData) {
      throw new HTTPException(404, {
        message: 'Budget not found',
      });
    }

    // Log the export action
    const details = `Exported budget: ${backupData.budget.nm} (${backupData.backupType}) with ${backupData.accounts.length} accounts, ${backupData.categories.length} categories, ${backupData.flows.length} flows`;
    await backupRepo.logAuditEvent(
      pgUserId,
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

    const options = getRepositoryOptions(c);

    // Get or create PostgreSQL user
    const pgUser = await getAuthenticatedPgUser(c, options);
    const userId = pgUser.id;

    // Use repository for data access
    const backupRepo = createBackupRepository(options);

    // Import budget (validation happens in repository using Zod schema)
    const result = await backupRepo.importBudget(
      userId,
      data,
      newBudgetName,
      scheduleStartDate,
    );

    // Log the import action
    const details = `Imported budget: ${newBudgetName} with ${result.accountCount} accounts, ${result.categoryCount} categories, ${result.flowCount} flows`;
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
      flowCount: result.flowCount,
      accountCount: result.accountCount,
      categoryCount: result.categoryCount,
    });
  } catch (error) {
    console.error('Error importing budget:', error);

    // Check if this is a validation error with the errors array
    const isValidationError =
      error instanceof Error && 'validationErrors' in error;

    if (isValidationError) {
      const validationError = error as Error & { validationErrors?: string[] };
      return c.json(
        {
          success: false,
          error: 'Backup validation failed',
          validationErrors: validationError.validationErrors || [],
        },
        400,
      );
    }

    throw new HTTPException(500, {
      message: `Failed to import budget: ${error instanceof Error ? error.message : String(error)}`,
    });
  }
});

export default app;
