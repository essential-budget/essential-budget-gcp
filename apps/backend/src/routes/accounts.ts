import { Hono } from 'hono';
import { createAccountRepository } from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import {
  CreateAccountSchema,
  UpdateAccountSchema,
  UpdateBalanceSchema
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { ZodError } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';

const accountsApp = new Hono<{ Variables: { user: DecodedIdToken; budgetId?: string; pgUserId?: string } }>();

// Apply auth middleware to all routes
accountsApp.use('*', authMiddleware);

// GET /api/budgets/:budgetId/accounts - Get all accounts for a budget
accountsApp.get('/budgets/:budgetId/accounts', requireBudgetAccess(), async (c) => {
  const budgetId = c.get('budgetId')!; // Set by middleware
  const options = getRepositoryOptions(c);

  try {
    const accountRepository = createAccountRepository(options);
    const accounts = await accountRepository.findByBudgetId(budgetId);
    return c.json({ accounts });
  } catch (error) {
    console.error('Error fetching accounts:', error);
    return c.json({ error: 'Failed to fetch accounts' }, 500);
  }
});

// GET /api/budgets/:budgetId/accounts/:id - Get a specific account
accountsApp.get('/budgets/:budgetId/accounts/:id', requireBudgetAccess(), async (c) => {
  const accountId = c.req.param('id');
  const options = getRepositoryOptions(c);

  try {
    const accountRepository = createAccountRepository(options);
    const account = await accountRepository.findById(accountId);
    if (!account) {
      return c.json({ error: 'Account not found' }, 404);
    }
    return c.json(account);
  } catch (error) {
    console.error('Error fetching account:', error);
    return c.json({ error: 'Failed to fetch account' }, 500);
  }
});

// POST /api/budgets/:budgetId/accounts - Create a new account
accountsApp.post('/budgets/:budgetId/accounts', requireBudgetAccess('edit'), async (c) => {
  const budgetId = c.get('budgetId')!; // Set by middleware
  const pgUserId = c.get('pgUserId')!; // Set by middleware
  const options = getRepositoryOptions(c);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = CreateAccountSchema.parse(body);

    // Get current accounts to determine sort order if not provided
    if (validated.sort === undefined) {
      const accountRepository = createAccountRepository(options);
      const existingAccounts = await accountRepository.findByBudgetId(budgetId);
      validated.sort = existingAccounts.length > 0
        ? Math.max(...existingAccounts.filter(a => a != null).map(a => a.sort)) + 1
        : 100;
    }

    const accountRepository = createAccountRepository(options);
    const account = await accountRepository.create(pgUserId, {
      bgt: budgetId,
      ...validated,
    });

    return c.json(account, 201);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error creating account:', error);
    return c.json({ error: 'Failed to create account' }, 500);
  }
});

// PUT /api/budgets/:budgetId/accounts/:id - Update an account
accountsApp.put('/budgets/:budgetId/accounts/:id', requireBudgetAccess('edit'), async (c) => {
  const accountId = c.req.param('id');
  const pgUserId = c.get('pgUserId')!; // Set by middleware
  const options = getRepositoryOptions(c);

  try {
    const body = await c.req.json();
    const validated = UpdateAccountSchema.parse(body);

    const accountRepository = createAccountRepository(options);
    const account = await accountRepository.update(pgUserId, accountId, validated);
    if (!account) {
      return c.json({ error: 'Account not found' }, 404);
    }

    return c.json(account);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating account:', error);
    return c.json({ error: 'Failed to update account' }, 500);
  }
});

// PATCH /api/budgets/:budgetId/accounts/:id - Partial update of an account
accountsApp.patch('/budgets/:budgetId/accounts/:id', requireBudgetAccess('edit'), async (c) => {
  const accountId = c.req.param('id');
  const pgUserId = c.get('pgUserId')!; // Set by middleware
  const options = getRepositoryOptions(c);

  try {
    const body = await c.req.json();
    const validated = UpdateAccountSchema.parse(body);

    const accountRepository = createAccountRepository(options);
    const account = await accountRepository.update(pgUserId, accountId, validated);
    if (!account) {
      return c.json({ error: 'Account not found' }, 404);
    }

    return c.json(account);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating account:', error);
    return c.json({ error: 'Failed to update account' }, 500);
  }
});

// PATCH /api/budgets/:budgetId/accounts/:id/balance - Update account balance
accountsApp.patch('/budgets/:budgetId/accounts/:id/balance', requireBudgetAccess('edit'), async (c) => {
  const accountId = c.req.param('id');
  const pgUserId = c.get('pgUserId')!; // Set by middleware
  const options = getRepositoryOptions(c);

  try {
    const body = await c.req.json();
    const validated = UpdateBalanceSchema.parse(body);

    const accountRepository = createAccountRepository(options);
    await accountRepository.updateBalance(pgUserId, accountId, validated.bal);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error updating balance:', error);
    return c.json({ error: 'Failed to update balance' }, 500);
  }
});

// POST /api/budgets/:budgetId/accounts/reorder - Batch update sort orders
accountsApp.post('/budgets/:budgetId/accounts/reorder', requireBudgetAccess('edit'), async (c) => {
  const options = getRepositoryOptions(c);

  try {
    const { updates } = await c.req.json();

    if (!Array.isArray(updates)) {
      return c.json({ error: 'Updates must be an array' }, 400);
    }

    const accountRepository = createAccountRepository(options);
    await accountRepository.batchUpdateSortOrders(updates);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error reordering accounts:', error);
    return c.json({ error: 'Failed to reorder accounts' }, 500);
  }
});

// DELETE /api/budgets/:budgetId/accounts/:id - Delete an account
accountsApp.delete('/budgets/:budgetId/accounts/:id', requireBudgetAccess('edit'), async (c) => {
  const accountId = c.req.param('id');
  const pgUserId = c.get('pgUserId')!; // Set by middleware
  const options = getRepositoryOptions(c);

  try {
    const accountRepository = createAccountRepository(options);
    await accountRepository.delete(pgUserId, accountId);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error deleting account:', error);
    return c.json({ error: 'Failed to delete account' }, 500);
  }
});

export default accountsApp;
