/**
 * Handler for GET /api/budgets/:id/bootstrap (mounted by routes/budgets.ts):
 * the one-request initial budget entry state (budget row plus the requested
 * includes, loaded concurrently).
 *
 * Lives in its own small module (same pattern as assignable-members.handler)
 * so its route test can exercise the real handler WITHOUT importing the
 * budgets.ts aggregate. That import was D-035's root preloader: budgets.ts
 * pulls the sharing/AI/flag sub-route chains into bun's shared test process
 * with real bindings, and every later mock-then-import route test lost the
 * initialization race to it (its mocks silently never attached). The repo
 * factories are injectable through `budgetsBootstrapDeps` so the test stubs
 * them directly, with no process-global mock.module at all.
 *
 * Security (CLAUDE.md rule 4): the route applies requireBudgetAccess() (view
 * gate) ahead of this handler; the repositories' findByBudgetId /
 * findByPublicBudget queries embed their own budget_access checks as the
 * second defence layer. Public viewers get masked account names and stripped
 * bank fields, same rules as the /accounts and /flows routes.
 */

import type { Context } from 'hono';
import { z } from 'zod';
import {
  createAccountRepository,
  createBudgetRepository,
  createCategoryRepository,
  createFlowEventChangeRepository,
  createFlowRepository,
} from '../repositories';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { maskAccountNames, stripBankFields } from '../utils/data-transformers';
import type {
  Account,
  Budget,
  BudgetPermission,
  Category,
  Flow,
  FlowEventChange,
} from '@my-eb-app/shared';

const BudgetBootstrapIncludeSchema = z.enum([
  'permission',
  'accounts',
  'categories',
  'flows',
  'changes',
]);

type BudgetBootstrapInclude = z.infer<typeof BudgetBootstrapIncludeSchema>;

const DEFAULT_BUDGET_BOOTSTRAP_INCLUDES: readonly BudgetBootstrapInclude[] = [
  'permission',
  'accounts',
  'categories',
  'flows',
  'changes',
];

interface BudgetBootstrapResponse {
  budget: Budget;
  permission?: BudgetPermission;
  accounts?: Account[];
  categories?: Category[];
  flows?: Flow[];
  changes?: FlowEventChange[];
}

class InvalidBootstrapIncludeError extends Error {
  constructor(public readonly include: string) {
    super(`Invalid bootstrap include: ${include}`);
    this.name = 'InvalidBootstrapIncludeError';
  }
}

function parseBudgetBootstrapIncludes(c: {
  req: { queries: (key: string) => string[] | undefined };
}): Set<BudgetBootstrapInclude> {
  const requested = c.req.queries('include');

  if (!requested || requested.length === 0) {
    return new Set(DEFAULT_BUDGET_BOOTSTRAP_INCLUDES);
  }

  const includes = new Set<BudgetBootstrapInclude>();
  for (const raw of requested) {
    const parsed = BudgetBootstrapIncludeSchema.safeParse(raw);
    if (!parsed.success) {
      throw new InvalidBootstrapIncludeError(raw);
    }
    includes.add(parsed.data);
  }

  return includes;
}

/**
 * Injectable repo factories so the route test can swap stubs without
 * mock.module-ing the shared `../repositories` barrel (which leaks
 * process-wide across bun test files). Mirrors `assignableMembersDeps`.
 */
export const budgetsBootstrapDeps = {
  createAccountRepository,
  createBudgetRepository,
  createCategoryRepository,
  createFlowEventChangeRepository,
  createFlowRepository,
};

/** Context variables the requireBudgetAccess view gate provides. */
interface BootstrapContextVars {
  budgetId: string;
  pgUserId: string;
  isPublic: boolean;
  usePublicPath: boolean;
  budget?: Budget;
}

export async function getBudgetBootstrapHandler(
  c: Context<{ Variables: BootstrapContextVars }>,
): Promise<Response> {
  const budgetId = c.get('budgetId');
  const pgUserId = c.get('pgUserId');
  const isPublic = c.get('isPublic');
  const usePublicPath = c.get('usePublicPath');
  const options = getRepositoryOptions(c);

  try {
    const includes = parseBudgetBootstrapIncludes(c);
    const budgetRepository =
      budgetsBootstrapDeps.createBudgetRepository(options);
    // requireBudgetAccess (view gate) already fetched this exact budget row;
    // fall back to a fresh fetch only if the middleware didn't stash it.
    const budget =
      c.get('budget') ?? (await budgetRepository.findById(budgetId, pgUserId));

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    const response: BudgetBootstrapResponse = { budget };
    const tasks: Promise<void>[] = [];

    if (includes.has('permission')) {
      // findById already computed the caller's permission as a subquery
      // (budget.perm); the previous getUserPermission call re-derived it
      // with up to 3 sequential fn_user_can_access_budget round-trips.
      if (budget.perm) {
        response.permission = budget.perm;
      } else {
        tasks.push(
          budgetRepository
            .getUserPermission(pgUserId, budgetId)
            .then((permission) => {
              response.permission = permission;
            }),
        );
      }
    }

    if (includes.has('accounts')) {
      const accountRepository =
        budgetsBootstrapDeps.createAccountRepository(options);
      tasks.push(
        (usePublicPath
          ? accountRepository.findByPublicBudget(pgUserId, budgetId)
          : accountRepository.findByBudgetId(pgUserId, budgetId)
        ).then((accounts) => {
          // Mask only for public viewers (no direct budget_access). Owners
          // and editors see real names so they can manage accounts.
          response.accounts = usePublicPath
            ? maskAccountNames(accounts)
            : accounts;
        }),
      );
    }

    if (includes.has('categories')) {
      const categoryRepository =
        budgetsBootstrapDeps.createCategoryRepository(options);
      tasks.push(
        (usePublicPath
          ? categoryRepository.findByPublicBudget(pgUserId, budgetId)
          : categoryRepository.findByBudgetId(pgUserId, budgetId)
        ).then((categories) => {
          response.categories = categories;
        }),
      );
    }

    if (includes.has('flows')) {
      const flowRepository = budgetsBootstrapDeps.createFlowRepository(options);
      // stripBankFields filters nulls, which also normalises the
      // (Flow | null)[] shape returned by findByPublicBudget. For public
      // budgets we always strip: same rule as the /flows route.
      const loadFlows = usePublicPath
        ? flowRepository.findByPublicBudget(pgUserId, budgetId)
        : flowRepository.findByBudgetId(pgUserId, budgetId);
      tasks.push(
        loadFlows.then((flows) => {
          response.flows = isPublic
            ? stripBankFields(flows)
            : (flows as Flow[]);
        }),
      );
    }

    if (includes.has('changes')) {
      const changeRepository =
        budgetsBootstrapDeps.createFlowEventChangeRepository(options);
      tasks.push(
        (usePublicPath
          ? changeRepository.findByPublicBudget(pgUserId, budgetId)
          : changeRepository.findByBudgetId(pgUserId, budgetId)
        ).then((changes) => {
          response.changes = changes;
        }),
      );
    }

    await Promise.all(tasks);
    return c.json(response);
  } catch (error) {
    if (error instanceof InvalidBootstrapIncludeError) {
      return c.json(
        { error: 'Invalid bootstrap include', include: error.include },
        400,
      );
    }
    console.error('Error fetching budget bootstrap:', error);
    return c.json({ error: 'Failed to fetch budget bootstrap' }, 500);
  }
}
