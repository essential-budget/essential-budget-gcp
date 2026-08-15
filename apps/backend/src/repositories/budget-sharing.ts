import type postgres from 'postgres';

/**
 * Is this budget shared with anybody other than the person acting on it?
 *
 * ONE DEFINITION, USED BY EVERY OWNERSHIP DECISION (R2, B5). Two tables now
 * record a fact against either a person or a budget - `receipt_product_names`
 * (migration 135) and `receipt_product_records` / `receipt_product_pairings`
 * (migrations 136 and 137) - and both answer the same question the same way: a
 * correction ALWAYS writes the person's row, and one made inside a SHARED
 * budget ALSO writes that budget's row so the other members' next scan gets it.
 * Written twice, the two would drift and one table would quietly stop
 * propagating.
 *
 * A FRAGMENT, NOT A QUERY, BECAUSE THE ANSWER MAY NOT BE READ SEPARATELY.
 * Asking "is this budget shared" and then writing on the answer is a
 * check-then-act, and this is the ownership boundary: a membership that changes
 * between the two would write the budget's row for a budget that no longer has
 * other members, or skip it for one that just gained them. Composed into the
 * writing statement's own `WHERE`, the question is answered by the same
 * statement that acts on it and there is no window at all.
 *
 * WHAT COUNTS AS SHARED is exactly what the app already SHOWS as shared: the
 * `share_count` on the budget list (`budget.repository.ts`), which counts
 * `budget_access` rows held by somebody else and still in date. Both of its
 * apparent oddities are deliberate and match that count:
 *
 *   - `shared_with_user_id IS NULL` counts. That is an invitation sent to an
 *     email address that has not signed in yet; the budget IS shared, and a
 *     correction made now is one the invitee gets when they arrive.
 *   - `accepted_at` is NOT required. A pending invitation is a share the owner
 *     has already made, and the budget row it writes is read by nobody until
 *     that member accepts - at which point it is exactly what B5 promises them.
 *
 * TWO THINGS ARE HONOURED, AND FOR ONE REASON. `expires_at`, because an expired
 * invitation grants nothing and the budget behind it is private again; and
 * `rejected_at`, because a DECLINED invitation grants nothing either and the
 * row it leaves behind outlives the decline (`declineInvite` sets the column
 * rather than deleting the row, which is what lets the invite list and the
 * re-invite cap tell "declined" from "never invited"). Without the second
 * predicate a budget nobody else can reach reads as shared for as long as that
 * row exists: every correction made in it writes a budget-owned row that no
 * second person will ever read, and R2's "a correction in a private budget
 * writes ONE row" is simply false for it. The rest of the app already reads it
 * this way - the invite list, the accept and decline paths, the shopping-list
 * assignee read and migration 073's public-visibility rule all require
 * `rejected_at IS NULL` - so a declined invitation counting as a share here
 * would also be this one predicate disagreeing with all of them.
 */
export function budgetIsSharedWithOthers(
  sql: postgres.Sql | postgres.TransactionSql,
  budgetId: string,
  pgUserId: string,
): postgres.PendingQuery<postgres.Row[]> {
  return sql`
    EXISTS (
      SELECT 1 FROM budget_access shared
      WHERE shared.budget_id = ${budgetId}::uuid
        AND (
          shared.shared_with_user_id IS NULL
          OR shared.shared_with_user_id <> ${pgUserId}::uuid
        )
        AND shared.rejected_at IS NULL
        AND (shared.expires_at IS NULL OR shared.expires_at > NOW())
    )
  `;
}
