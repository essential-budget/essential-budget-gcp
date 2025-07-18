import * as admin from 'firebase-admin';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { logger } from 'firebase-functions';

// Initialize Firebase Admin SDK if not already initialized
if (!admin.apps.length) {
  admin.initializeApp();
}

/**
 * Scheduled Cloud Function that runs every hour to delete budgets marked for deletion.
 * 
 * This function:
 * 1. Queries all users in the Firestore database
 * 2. For each user, finds budgets where x === true (marked for deletion)
 * 3. Uses Firebase Admin SDK's recursiveDelete() to remove the budget document
 *    and ALL its subcollections (accounts, categories, items, changes, history)
 * 4. Logs all operations for audit purposes
 * 
 * The recursiveDelete() API automatically handles:
 * - Deleting the budget document
 * - Recursively deleting all subcollections under the budget
 * - Nested subcollections at any depth
 * - Batch operations for performance
 * - Atomic operations to prevent partial deletions
 */
export const budgetCleanupScheduled = onSchedule(
  {
    schedule: "0 * * * *", // Every hour at minute 0 (e.g., 1:00, 2:00, 3:00, etc.)
    timeoutSeconds: 540,   // 9 minutes maximum execution time
    memory: "1GiB",        // Allocate sufficient memory for large operations
    region: "us-central1", // Deploy to us-central1 region
  },
  async (event) => {
    const startTime = Date.now();
    logger.info("Starting scheduled budget cleanup", { timestamp: new Date().toISOString() });

    const db = admin.firestore();
    let totalBudgetsDeleted = 0;
    let totalErrors = 0;

    try {
      // Get all users from the database
      const usersSnapshot = await db.collection('users').get();
      logger.info(`Found ${usersSnapshot.size} users to check for budget deletions`);

      // Process each user's budgets
      for (const userDoc of usersSnapshot.docs) {
        const userId = userDoc.id;
        
        try {
          // Query for budgets marked for deletion (x: true)
          const budgetsQuery = await userDoc.ref
            .collection('budgets')
            .where('x', '==', true)
            .get();

          if (budgetsQuery.empty) {
            logger.debug(`No budgets marked for deletion found for user: ${userId}`);
            continue;
          }

          logger.info(`Found ${budgetsQuery.size} budget(s) marked for deletion for user: ${userId}`);

          // Delete each marked budget
          for (const budgetDoc of budgetsQuery.docs) {
            const budgetId = budgetDoc.id;
            const budgetData = budgetDoc.data();
            
            try {
              // Log budget details before deletion for audit trail
              logger.info(`Deleting budget: ${budgetId} for user: ${userId}`, {
                budgetName: budgetData.nm || 'Unknown',
                currency: budgetData.cur || 'Unknown',
                deletionMarkedDate: budgetData.ddt || 'Unknown',
                userId,
                budgetId
              });

              // Use Firebase Admin SDK's recursiveDelete to remove the budget 
              // and ALL its subcollections (accounts, categories, items, changes, history)
              await db.recursiveDelete(budgetDoc.ref);

              totalBudgetsDeleted++;
              logger.info(`Successfully deleted budget: ${budgetId} for user: ${userId}`);

            } catch (budgetError) {
              totalErrors++;
              logger.error(`Failed to delete budget ${budgetId} for user ${userId}:`, {
                error: budgetError,
                budgetId,
                userId,
                budgetName: budgetData.nm || 'Unknown'
              });
              
              // Continue processing other budgets even if one fails
              continue;
            }
          }

        } catch (userError) {
          totalErrors++;
          logger.error(`Failed to process budgets for user ${userId}:`, {
            error: userError,
            userId
          });
          
          // Continue processing other users even if one fails
          continue;
        }
      }

      const executionTime = Date.now() - startTime;
      logger.info("Scheduled budget cleanup completed", {
        totalBudgetsDeleted,
        totalErrors,
        executionTimeMs: executionTime,
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      const executionTime = Date.now() - startTime;
      logger.error("Scheduled budget cleanup failed:", {
        error,
        totalBudgetsDeleted,
        totalErrors,
        executionTimeMs: executionTime,
        timestamp: new Date().toISOString()
      });
      
      // Re-throw the error to mark the function execution as failed
      throw error;
    }
  }
);