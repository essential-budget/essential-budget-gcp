/**
 * Typed errors for shopping-list operations.
 *
 * Mirrors `sharing.errors.ts`: instanceof checks instead of fragile message
 * matching, each error carrying its own HTTP status so the global handler maps
 * it to a clear 4xx (never a swallowed 500 or a misleading 404).
 */

/**
 * An item was assigned (`asgn`) to a user who is not an accepted member of this
 * budget. Surfaced as a 403 so the editor gets clear feedback instead of a
 * silent 0-row null (which the route would render as a misleading 404) or an FK
 * 500. The set of valid assignees is exactly the assignable-members roster
 * (any accepted budget_access member; pending/rejected are excluded), kept in
 * sync with `BudgetRepository.getAssignableMembers`.
 */
export class AssigneeNotMemberError extends Error {
  readonly statusCode = 403;
  readonly code = 'ASSIGNEE_NOT_MEMBER';

  constructor() {
    super('You can only assign an item to a member of this budget.');
    this.name = 'AssigneeNotMemberError';
  }
}

/** Check if an error is a known shopping-list error. */
export function isAssigneeNotMemberError(
  error: unknown,
): error is AssigneeNotMemberError {
  return error instanceof AssigneeNotMemberError;
}
