import { Hono } from 'hono';
import {
  createAccountRepository,
  createBudgetRepository,
} from '../repositories';
import { authMiddleware } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator, queryValidator } from '../utils/validation-helpers';
import { maskAccountNames } from '../utils/data-transformers';
import { isAccountError } from '../errors/account.errors';
import {
  CreateAccountSchema,
  UpdateAccountSchema,
  DeleteAccountQuerySchema,
  ACCESS_TYPE,
} from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { sql } from '../db/config';
import { checkResourceLimit } from '../utils/resource-limits';
import { isVersionConflictError } from '../errors/version-conflict.error';

const accountsApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    budgetId?: string;
    pgUserId?: string;
    isPublic: boolean;
    usePublicPath: boolean;
  };
}>();

// Apply auth middleware to all routes
accountsApp.use('*', authMiddleware);

// GET /api/budgets/:budgetId/accounts - Get all accounts for a budget
accountsApp.get(
  '/budgets/:budgetId/accounts',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!; // Set by middleware
    const pgUserId = c.get('pgUserId')!;
    const usePublicPath = c.get('usePublicPath');
    const options = getRepositoryOptions(c);

    try {
      const accountRepository = createAccountRepository(options);

      const accounts = usePublicPath
        ? await accountRepository.findByPublicBudget(pgUserId, budgetId)
        : await accountRepository.findByBudgetId(pgUserId, budgetId);

      // Mask account names ONLY for public viewers (subscribers without
      // budget_access). Owners and editors with direct access see the real
      // DB names so they can manage accounts (the masked label is read-only
      // because it's a derived display name, not the real identifier — an
      // owner who only ever saw masked names couldn't add a new account or
      // edit an existing one).
      if (usePublicPath) {
        return c.json({ accounts: maskAccountNames(accounts) });
      }

      return c.json({ accounts });
    } catch (error) {
      console.error('Error fetching accounts:', error);
      return c.json({ error: 'Failed to fetch accounts' }, 500);
    }
  },
);

// POST /api/budgets/:budgetId/accounts - Create a new account
accountsApp.post(
  '/budgets/:budgetId/accounts',
  requireBudgetAccess('edit'),
  jsonValidator(CreateAccountSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const options = getRepositoryOptions(c);
    const validated = c.req.valid('json');

    try {
      // Check resource limit
      const limitCheck = await checkResourceLimit(sql, budgetId, 'accounts');
      if (!limitCheck.allowed) {
        return c.json(
          {
            error: `Account limit reached (${limitCheck.used}/${limitCheck.limit} per budget).`,
          },
          429,
        );
      }

      // Get current accounts to determine sort order if not provided
      if (validated.sort === undefined) {
        const accountRepository = createAccountRepository(options);
        const existingAccounts = await accountRepository.findByBudgetId(
          pgUserId,
          budgetId,
        );
        validated.sort =
          existingAccounts.length > 0
            ? Math.max(
                ...existingAccounts.filter((a) => a != null).map((a) => a.sort),
              ) + 1
            : 100;
      }

      const accountRepository = createAccountRepository(options);
      const account = await accountRepository.create(pgUserId, {
        bgt: budgetId,
        ...validated,
      });

      return c.json(account, 201);
    } catch (error) {
      // Surface limit errors as 429 (authoritative check in repository transaction)
      if (error instanceof Error && error.message.includes('limit reached')) {
        return c.json({ error: error.message }, 429);
      }
      console.error('Error creating account:', error);
      return c.json({ error: 'Failed to create account' }, 500);
    }
  },
);

// PUT /api/budgets/:budgetId/accounts/:id - Update an account
accountsApp.put(
  '/budgets/:budgetId/accounts/:id',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateAccountSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const accountId = c.req.param('id');
    const pgUserId = c.get('pgUserId')!;
    const options = getRepositoryOptions(c);
    const validated = c.req.valid('json');

    try {
      // Check if budget is public - name changes are not allowed (legal requirement)
      const budgetRepository = createBudgetRepository(options);
      const budget = await budgetRepository.findById(budgetId, pgUserId);
      const isPublic = budget?.acc === ACCESS_TYPE.PUBLIC;

      // Strip name from updates on public budgets to protect real account names
      const updates = isPublic ? { ...validated, nm: undefined } : validated;

      const accountRepository = createAccountRepository(options);

      const account = await accountRepository.update(
        pgUserId,
        accountId,
        updates,
      );
      if (!account) {
        return c.json({ error: 'Account not found' }, 404);
      }

      // Always return real (unmasked) account data from mutations
      // Frontend will reload accounts to get consistent masked view for public budgets
      return c.json(account);
    } catch (error) {
      // Re-throw version conflict errors for global handler to return 409
      if (isVersionConflictError(error)) {
        throw error;
      }
      console.error('Error updating account:', error);
      return c.json({ error: 'Failed to update account' }, 500);
    }
  },
);

// DELETE /api/budgets/:budgetId/accounts/:id - Delete an account. With
// ?replacementAccountId its flows (and transfers into it) move to that
// account first; it must be another account in this budget, or the delete is
// refused with 400 INVALID_REPLACEMENT_ACCOUNT and nothing changes. Without
// one, the account's flows are deleted with it.
accountsApp.delete(
  '/budgets/:budgetId/accounts/:id',
  requireBudgetAccess('edit'),
  queryValidator(DeleteAccountQuerySchema),
  async (c) => {
    const accountId = c.req.param('id');
    const budgetId = c.get('budgetId')!; // Set by middleware
    const pgUserId = c.get('pgUserId')!; // Set by middleware
    const { replacementAccountId } = c.req.valid('query');
    const options = getRepositoryOptions(c);

    try {
      const accountRepository = createAccountRepository(options);
      await accountRepository.delete(
        pgUserId,
        budgetId,
        accountId,
        replacementAccountId,
      );
      return c.json({ success: true });
    } catch (error) {
      // An invalid replacement (400), or a bank-linked account deleted by a
      // non-owner (403): deleting it detaches the bank link that only an
      // owner may unlink.
      if (isAccountError(error)) {
        return c.json(
          { error: error.message, code: error.code },
          error.statusCode,
        );
      }
      console.error('Error deleting account:', error);
      return c.json({ error: 'Failed to delete account' }, 500);
    }
  },
);

export default accountsApp;
