import { BaseRepository, type RepositoryOptions } from './base.repository';

/**
 * The database facts the support context capsule reads about the caller
 * (support tickets A1, spec §5, milestone R9 and S9; representation in
 * `SupportContextSchema`). Counts and timestamps only, never content: the
 * capsule's allowlist excludes budget, transaction and receipt data,
 * balances, the IP address, the Firebase uid and anything about other users,
 * and nothing here selects a column that could carry them.
 *
 * Every statement is scoped to `pgUserId` (the PostgreSQL id; the Firebase
 * uid never reaches this class as a parameter). Each method is one lookup
 * the builder (`support-context.service.ts`) isolates with
 * `Promise.allSettled`, so a failing table degrades its own fields to null
 * and never the whole capsule. The recent-errors read is NOT here: it goes
 * through `FrontendErrorRepository.listForUser`, the one sanctioned read of
 * `frontend_errors` (`fn_frontend_errors_for_user`, SECURITY DEFINER; S6).
 */

export interface UserFacts {
  /** `users.created_at` */
  createdAt: Date;
  /** `users.last_login` (the column is `last_login`, not `last_login_at`; ground truth §13). */
  lastLogin: Date | null;
}

export interface PlaidFacts {
  /** Whether the caller has any Plaid item. */
  linked: boolean;
  /** `max(plaid_accounts.last_fetched_at)` across the caller's items. */
  lastSyncAt: Date | null;
  /** `plaid_items.status` of the most recently updated item. */
  lastSyncStatus: string | null;
}

interface UserFactsRow {
  created_at: Date;
  last_login: Date | null;
}

interface PlaidFactsRow {
  item_count: number;
  last_sync_at: Date | null;
  last_sync_status: string | null;
}

interface CountRow {
  count: number;
}

export class SupportContextRepository extends BaseRepository<never> {
  /** Null when the user row is gone (the caller's account is mid-deletion). */
  async userFacts(pgUserId: string): Promise<UserFacts | null> {
    const [row] = await this.sqlClient<UserFactsRow[]>`
      SELECT u.created_at, u.last_login
      FROM users u
      WHERE u.id = ${pgUserId}::uuid
    `;
    if (!row) return null;
    return { createdAt: row.created_at, lastLogin: row.last_login };
  }

  async plaidFacts(pgUserId: string): Promise<PlaidFacts> {
    const [row] = await this.sqlClient<PlaidFactsRow[]>`
      SELECT
        (SELECT count(*)::int FROM plaid_items i WHERE i.user_id = ${pgUserId}::uuid) AS item_count,
        (SELECT max(a.last_fetched_at)
           FROM plaid_accounts a
           JOIN plaid_items i ON i.id = a.plaid_item_id
          WHERE i.user_id = ${pgUserId}::uuid) AS last_sync_at,
        (SELECT i.status FROM plaid_items i
          WHERE i.user_id = ${pgUserId}::uuid
          ORDER BY i.updated_at DESC, i.id DESC
          LIMIT 1) AS last_sync_status
    `;
    return {
      linked: row.item_count > 0,
      lastSyncAt: row.last_sync_at,
      lastSyncStatus: row.last_sync_status,
    };
  }

  /** Budgets the caller owns (`budget_access.permission = 'owner'`). */
  async budgetCount(pgUserId: string): Promise<number> {
    const [row] = await this.sqlClient<CountRow[]>`
      SELECT count(*)::int AS count
      FROM budget_access ba
      WHERE ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.permission = 'owner'
    `;
    return row.count;
  }

  /** Receipts the caller captured (`receipts.created_by_user_id`). A count, never a row. */
  async receiptCount(pgUserId: string): Promise<number> {
    const [row] = await this.sqlClient<CountRow[]>`
      SELECT count(*)::int AS count
      FROM receipts r
      WHERE r.created_by_user_id = ${pgUserId}::uuid
    `;
    return row.count;
  }
}

export function createSupportContextRepository(
  options?: RepositoryOptions,
): SupportContextRepository {
  return new SupportContextRepository(options);
}
