import { Hono } from 'hono';
import { budgetRepository } from '../repositories/budget.repository';
import { UserRepository } from '../repositories/user.repository';
import { z } from 'zod';

// Initialize user repository
const userRepository = new UserRepository();

// Type for user context from auth middleware
interface UserContext {
  user?: {
    uid: string;
    email: string;
  };
}

const budgetRoutes = new Hono<{ Variables: UserContext }>();

// Middleware to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(firebaseUid: string, email: string) {
  return userRepository.findOrCreate(firebaseUid, email);
}

// GET /api/budgets - Get all budgets for the authenticated user
budgetRoutes.get('/', async (c) => {
  const user = c.get('user'); // Auth middleware sets this
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email);
    const budgets = await budgetRepository.findByUserId(pgUser.id);
    return c.json(budgets);
  } catch (error) {
    console.error('Error fetching budgets:', error);
    return c.json({ error: 'Failed to fetch budgets' }, 500);
  }
});

// GET /api/budgets/:id - Get a specific budget
budgetRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email);
    const budget = await budgetRepository.findById(budgetId, pgUser.id);

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    return c.json(budget);
  } catch (error) {
    console.error('Error fetching budget:', error);
    return c.json({ error: 'Failed to fetch budget' }, 500);
  }
});

// POST /api/budgets - Create a new budget
budgetRoutes.post('/', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const body = await c.req.json();
    const pgUser = await ensurePostgresUser(user.uid, user.email);

    // Create budget with Firestore-compatible structure
    const budget = await budgetRepository.create(pgUser.id, body);
    return c.json(budget, 201);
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
  const budgetId = c.req.param('id');

  try {
    const body = await c.req.json();
    const pgUser = await ensurePostgresUser(user.uid, user.email);
    const budget = await budgetRepository.update(budgetId, pgUser.id, body);

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    return c.json(budget);
  } catch (error) {
    if (error instanceof z.ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating budget:', error);
    return c.json({ error: 'Failed to update budget' }, 500);
  }
});

// DELETE /api/budgets/:id - Soft delete a budget
budgetRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email);
    const success = await budgetRepository.delete(budgetId, pgUser.id);

    if (!success) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    return c.json({ message: 'Budget deleted successfully' });
  } catch (error) {
    console.error('Error deleting budget:', error);
    return c.json({ error: 'Failed to delete budget' }, 500);
  }
});

// POST /api/budgets/:id/select - Select a budget as current
budgetRoutes.post('/:id/select', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email);

    // Verify user has access to this budget
    const budget = await budgetRepository.findById(budgetId, pgUser.id);
    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    // Select the budget
    await budgetRepository.selectBudget(budgetId);
    return c.json({ message: 'Budget selected' });
  } catch (error) {
    console.error('Error selecting budget:', error);
    return c.json({ error: 'Failed to select budget' }, 500);
  }
});

// POST /api/budgets/reorder - Reorder budgets
budgetRoutes.post('/reorder', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const body = await c.req.json();
    const { budgetId, newPosition } = body;

    if (!budgetId || typeof newPosition !== 'number') {
      return c.json({ error: 'Invalid input. Required: budgetId, newPosition' }, 400);
    }

    const pgUser = await ensurePostgresUser(user.uid, user.email);
    await budgetRepository.changeBudgetSort(budgetId, newPosition, pgUser.id);

    return c.json({ message: 'Budget reordered successfully' });
  } catch (error) {
    console.error('Error reordering budgets:', error);
    return c.json({ error: 'Failed to reorder budgets' }, 500);
  }
});

export default budgetRoutes;