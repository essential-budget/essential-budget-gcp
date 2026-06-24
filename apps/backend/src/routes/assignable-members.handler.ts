/**
 * Handler for GET /api/budgets/:id/assignable-members (shopping-list + recipes
 * plan slice 7.1b, D12 model C: anyone-assigns-anyone) - the roster a
 * shopping-list item can be assigned to.
 *
 * Lives in its own small module (mounted by budgets-sharing.routes) so its
 * wiring can be unit-tested without importing that 1100-line route file under
 * bun's process-global mock.module (importing it amid a sibling test's partial
 * `../repositories` mock throws "Export not found"). This file's only deps are
 * the budget repo factory + getRepositoryOptions.
 *
 * Security (CLAUDE.md rule 4): the route applies requireBudgetAccess('edit')
 * (D12 guardrail 2 - assignment is an edit capability), and the repository query
 * embeds the SAME atomic budget_access edit check as a second defence layer, so
 * a non-editor would get an empty roster from the query even if the gate were
 * bypassed. Purpose-built for assignment only: it does NOT relax `/:id/shares`
 * or its shareDetailsVisibleToAll privacy feature (D12 guardrail 1). Returns the
 * minimal identity {pgUserId, label} (D12 guardrail 3); no other PII. pgUserId
 * is used for the DB query; the firebaseUid for SSE travels via
 * getRepositoryOptions, never as an argument.
 */

import type { Context } from 'hono';
import { createBudgetRepository } from '../repositories';
import { getRepositoryOptions } from '../utils/repository-helpers';

/**
 * Injectable repo factory so the route test can swap a stub without
 * mock.module-ing the shared `../repositories` barrel (which leaks process-wide
 * across bun test files). Mirrors the recipes route's `recipeImportDeps` seam.
 */
export const assignableMembersDeps = {
  createBudgetRepository,
};

export async function getAssignableMembersHandler(c: Context) {
  const budgetId = c.get('budgetId') as string;
  const pgUserId = c.get('pgUserId') as string;
  const options = getRepositoryOptions(c);

  try {
    const budgetRepository =
      assignableMembersDeps.createBudgetRepository(options);
    const members = await budgetRepository.getAssignableMembers(
      budgetId,
      pgUserId,
    );
    return c.json(members);
  } catch (error) {
    console.error('Error fetching assignable members:', error);
    return c.json(
      {
        error: 'Failed to fetch assignable members',
        details: 'An internal error occurred',
      },
      500,
    );
  }
}
