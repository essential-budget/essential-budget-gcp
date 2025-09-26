import { Hono } from 'hono';
import { BudgetRepository } from '../repositories/budget.repository';
import { UserRepository } from '../repositories/user.repository';
import { FirestoreBudgetService } from '../services/firestore-budget.service';
import { createBudgetDto, updateBudgetDto } from '@my-eb-app/shared';
import { z } from 'zod';

// Type for user context
interface UserContext {
  user?: {
    uid: string;
    email: string;
  };
}

const budgetRoutes = new Hono<{ Variables: UserContext }>();

// Initialize repositories and services
const pgBudgetRepo = new BudgetRepository();
const pgUserRepo = new UserRepository();
const firestoreService = new FirestoreBudgetService();

// Feature flag for gradual rollout
const usePostgres = (userId: string): boolean => {
  // Environment variable override
  if (process.env.USE_POSTGRES === 'true') return true;
  if (process.env.USE_POSTGRES === 'false') return false;

  // Percentage-based rollout (e.g., 10% of users)
  if (process.env.POSTGRES_ROLLOUT_PERCENTAGE) {
    const percentage = parseInt(process.env.POSTGRES_ROLLOUT_PERCENTAGE, 10);
    const hash = userId.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
    return (hash % 100) < percentage;
  }

  // Specific user allowlist
  if (process.env.POSTGRES_USER_ALLOWLIST) {
    const allowlist = process.env.POSTGRES_USER_ALLOWLIST.split(',');
    return allowlist.includes(userId);
  }

  // Default to Firestore
  return false;
};

// Middleware to get or create PostgreSQL user
async function ensurePostgresUser(firebaseUid: string, email: string) {
  return pgUserRepo.findOrCreate(firebaseUid, email);
}

// GET /api/budgets - Get all budgets for the authenticated user
budgetRoutes.get('/', async (c) => {
  const user = c.get('user'); // Assumes auth middleware sets this
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const firebaseUid = user.uid;
  const email = user.email;

  try {
    if (usePostgres(firebaseUid)) {
      // Use PostgreSQL
      const pgUser = await ensurePostgresUser(firebaseUid, email);
      const budgets = await pgBudgetRepo.findByUserId(pgUser.id);
      return c.json({ budgets, source: 'postgresql' });
    } else {
      // Use Firestore
      const budgets = await firestoreService.findByUserId(firebaseUid);
      return c.json({ budgets, source: 'firestore' });
    }
  } catch (error) {
    console.error('Error fetching budgets:', error);
    return c.json({ error: 'Failed to fetch budgets' }, 500);
  }
});

// GET /api/budgets/:id - Get a specific budget
budgetRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const firebaseUid = user.uid;
  const email = user.email;
  const budgetId = c.req.param('id');

  try {
    if (usePostgres(firebaseUid)) {
      // Use PostgreSQL
      const pgUser = await ensurePostgresUser(firebaseUid, email);
      const budget = await pgBudgetRepo.getBudgetWithRelations(budgetId, pgUser.id);

      if (!budget) {
        return c.json({ error: 'Budget not found' }, 404);
      }

      return c.json({ budget, source: 'postgresql' });
    } else {
      // Use Firestore
      const budget = await firestoreService.findById(firebaseUid, budgetId);

      if (!budget) {
        return c.json({ error: 'Budget not found' }, 404);
      }

      return c.json({ budget, source: 'firestore' });
    }
  } catch (error) {
    console.error('Error fetching budget:', error);
    return c.json({ error: 'Failed to fetch budget' }, 500);
  }
});

// POST /api/budgets - Create a new budget
budgetRoutes.post('/', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const firebaseUid = user.uid;
  const email = user.email;

  try {
    const body = await c.req.json();
    const validatedData = createBudgetDto.parse(body);

    let budget;

    if (usePostgres(firebaseUid)) {
      // Use PostgreSQL
      const pgUser = await ensurePostgresUser(firebaseUid, email);
      budget = await pgBudgetRepo.create(pgUser.id, validatedData);

      // Dual-write to Firestore for consistency during migration
      if (process.env.ENABLE_DUAL_WRITE === 'true') {
        try {
          await firestoreService.create(firebaseUid, validatedData);
        } catch (dualWriteError) {
          console.error('Dual-write to Firestore failed:', dualWriteError);
          // Don't fail the request if dual-write fails
        }
      }
    } else {
      // Use Firestore
      budget = await firestoreService.create(firebaseUid, validatedData);
    }

    return c.json({ budget }, 201);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error creating budget:', error);
    return c.json({ error: 'Failed to create budget' }, 500);
  }
});

// PUT /api/budgets/:id - Update a budget
budgetRoutes.put('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const firebaseUid = user.uid;
  const email = user.email;
  const budgetId = c.req.param('id');

  try {
    const body = await c.req.json();
    const validatedData = updateBudgetDto.parse(body);

    let budget;

    if (usePostgres(firebaseUid)) {
      // Use PostgreSQL
      const pgUser = await ensurePostgresUser(firebaseUid, email);
      budget = await pgBudgetRepo.update(budgetId, pgUser.id, validatedData);

      if (!budget) {
        return c.json({ error: 'Budget not found' }, 404);
      }

      // Dual-write to Firestore for consistency
      if (process.env.ENABLE_DUAL_WRITE === 'true') {
        try {
          await firestoreService.update(firebaseUid, budgetId, validatedData);
        } catch (dualWriteError) {
          console.error('Dual-write to Firestore failed:', dualWriteError);
        }
      }
    } else {
      // Use Firestore
      budget = await firestoreService.update(firebaseUid, budgetId, validatedData);

      if (!budget) {
        return c.json({ error: 'Budget not found' }, 404);
      }
    }

    return c.json({ budget });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating budget:', error);
    return c.json({ error: 'Failed to update budget' }, 500);
  }
});

// DELETE /api/budgets/:id - Delete a budget
budgetRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const firebaseUid = user.uid;
  const email = user.email;
  const budgetId = c.req.param('id');

  try {
    let success;

    if (usePostgres(firebaseUid)) {
      // Use PostgreSQL
      const pgUser = await ensurePostgresUser(firebaseUid, email);
      success = await pgBudgetRepo.delete(budgetId, pgUser.id);

      // Dual-write deletion to Firestore
      if (process.env.ENABLE_DUAL_WRITE === 'true' && success) {
        try {
          await firestoreService.delete(firebaseUid, budgetId);
        } catch (dualWriteError) {
          console.error('Dual-write deletion to Firestore failed:', dualWriteError);
        }
      }
    } else {
      // Use Firestore
      success = await firestoreService.delete(firebaseUid, budgetId);
    }

    if (!success) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    return c.json({ message: 'Budget deleted successfully' });
  } catch (error) {
    console.error('Error deleting budget:', error);
    return c.json({ error: 'Failed to delete budget' }, 500);
  }
});

// GET /api/budgets/:id/summary - Get budget summary with aggregations
budgetRoutes.get('/:id/summary', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const firebaseUid = user.uid;
  const email = user.email;
  const budgetId = c.req.param('id');

  try {
    if (usePostgres(firebaseUid)) {
      // Use PostgreSQL
      const pgUser = await ensurePostgresUser(firebaseUid, email);
      const summary = await pgBudgetRepo.getBudgetSummary(budgetId, pgUser.id);

      if (!summary) {
        return c.json({ error: 'Budget not found' }, 404);
      }

      return c.json({ summary, source: 'postgresql' });
    } else {
      // For Firestore, we'd need to implement similar aggregation logic
      return c.json({ error: 'Summary not available for Firestore' }, 501);
    }
  } catch (error) {
    console.error('Error fetching budget summary:', error);
    return c.json({ error: 'Failed to fetch budget summary' }, 500);
  }
});

export default budgetRoutes;