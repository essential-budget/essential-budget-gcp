/**
 * PlaidRepository handles database operations for Plaid items and accounts.
 *
 * RLS: Uses direct user_id ownership checks (NOT budget_access JOINs)
 * because Plaid connections are user-level resources.
 *
 * All queries MUST include WHERE user_id = ${pgUserId}::uuid
 */
import { sql } from '../db/config';
import { encrypt, decrypt } from '../utils/encryption';
import type postgres from 'postgres';

// ============================================
// Row Types (database schema)
// ============================================

export interface PlaidItemRow {
  id: string;
  user_id: string;
  item_id: string;
  institution_id: string | null;
  institution_name: string | null;
  status: 'active' | 'requires_update' | 'disabled';
  transactions_cursor: string | null;
  created_at: Date;
  updated_at: Date;
}

/**
 * Shared institution metadata cache keyed by Plaid's institution_id.
 * One row per institution_id, joined by plaid_items.institution_id.
 * Logo is stored once and shared across every user that links the same bank.
 */
export interface PlaidInstitutionRow {
  institution_id: string;
  name: string | null;
  /** Base64 PNG (152x152). Empty string means Plaid has no logo for this institution. */
  logo: string | null;
  primary_color: string | null;
  url: string | null;
  fetched_at: Date;
  updated_at: Date;
}

/** One budget account backed by a Plaid account, with its display name. */
export interface PlaidBudgetAccountLink {
  plaid_account_id: string;
  budget_account_id: string;
  account_name: string;
}

export interface PlaidAccountRow {
  id: string;
  plaid_item_id: string;
  account_id: string;
  name: string;
  official_name: string | null;
  type: string;
  subtype: string | null;
  mask: string | null;
  budget_account_id: string | null;
  last_fetched_balance: number | null;
  last_fetched_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

// ============================================
// PlaidRepository Class
// ============================================

export class PlaidRepository {
  private sqlClient: postgres.Sql | postgres.TransactionSql;

  constructor(transactionClient?: postgres.TransactionSql) {
    this.sqlClient = transactionClient || sql;
  }

  // ============================================
  // Plaid Items
  // ============================================

  /**
   * Creates a new Plaid item with encrypted access token
   */
  async createItem(
    pgUserId: string,
    accessToken: string,
    itemId: string,
    institutionId: string | null,
    institutionName: string | null,
  ): Promise<PlaidItemRow> {
    const encryptedToken = encrypt(accessToken);

    const [item] = await this.sqlClient<PlaidItemRow[]>`
      INSERT INTO plaid_items (
        user_id,
        access_token,
        item_id,
        institution_id,
        institution_name,
        status
      ) VALUES (
        ${pgUserId}::uuid,
        ${encryptedToken},
        ${itemId},
        ${institutionId},
        ${institutionName},
        'active'
      )
      RETURNING id, user_id, item_id, institution_id, institution_name, status, transactions_cursor, created_at, updated_at
    `;

    return item;
  }

  /**
   * Gets a Plaid item by ID with ownership check.
   * Does NOT return access_token - use getAccessToken() when token is needed.
   */
  async getItemById(
    pgUserId: string,
    itemId: string,
  ): Promise<PlaidItemRow | null> {
    const [item] = await this.sqlClient<PlaidItemRow[]>`
      SELECT id, user_id, item_id, institution_id, institution_name, status, transactions_cursor, created_at, updated_at
      FROM plaid_items
      WHERE id = ${itemId}::uuid
        AND user_id = ${pgUserId}::uuid
    `;

    return item || null;
  }

  /**
   * Gets a Plaid item by Plaid's item_id with ownership check.
   * Does NOT return access_token - use getAccessToken() when token is needed.
   */
  async getItemByPlaidItemId(
    pgUserId: string,
    plaidItemId: string,
  ): Promise<PlaidItemRow | null> {
    const [item] = await this.sqlClient<PlaidItemRow[]>`
      SELECT id, user_id, item_id, institution_id, institution_name, status, transactions_cursor, created_at, updated_at
      FROM plaid_items
      WHERE item_id = ${plaidItemId}
        AND user_id = ${pgUserId}::uuid
    `;

    return item || null;
  }

  /**
   * Gets a Plaid item by Plaid's item_id WITHOUT ownership check.
   * Used by webhook handler to find items from Plaid callbacks.
   *
   * Note: No user_id check because webhooks don't have user context.
   * The item_id is globally unique across all users.
   *
   * @returns Item info including user_id (for notification routing)
   */
  async getItemByPlaidItemIdForWebhook(plaidItemId: string): Promise<{
    id: string;
    user_id: string;
    plaid_item_id: string;
    institution_name: string | null;
    status: string;
  } | null> {
    // row-security-ignore: Webhook handler lookup - no user context available
    // item_id is globally unique and this is a server-to-server callback
    const [item] = await this.sqlClient<
      Array<{
        id: string;
        user_id: string;
        plaid_item_id: string;
        institution_name: string | null;
        status: string;
      }>
    >`
      SELECT
        id,
        user_id,
        item_id AS plaid_item_id,
        institution_name,
        status
      FROM plaid_items
      WHERE item_id = ${plaidItemId}
    `;

    return item || null;
  }

  /**
   * Gets all Plaid items for a user
   */
  async getItemsByUserId(pgUserId: string): Promise<PlaidItemRow[]> {
    const items = await this.sqlClient<PlaidItemRow[]>`
      SELECT id, user_id, item_id, institution_id, institution_name, status, transactions_cursor, created_at, updated_at
      FROM plaid_items
      WHERE user_id = ${pgUserId}::uuid
      ORDER BY created_at DESC
    `;

    return items;
  }

  /**
   * Gets the decrypted access token for a Plaid item with ownership check.
   * Use this only when making Plaid API calls that require the token.
   */
  async getAccessToken(
    pgUserId: string,
    itemId: string,
  ): Promise<string | null> {
    const [row] = await this.sqlClient<Array<{ access_token: string }>>`
      SELECT access_token
      FROM plaid_items
      WHERE id = ${itemId}::uuid
        AND user_id = ${pgUserId}::uuid
    `;

    if (!row) return null;

    return decrypt(row.access_token);
  }

  /**
   * Updates item status (active, requires_update, disabled)
   */
  async updateItemStatus(
    pgUserId: string,
    itemId: string,
    status: 'active' | 'requires_update' | 'disabled',
  ): Promise<void> {
    await this.sqlClient`
      UPDATE plaid_items
      SET status = ${status},
          updated_at = NOW()
      WHERE id = ${itemId}::uuid
        AND user_id = ${pgUserId}::uuid
    `;
  }

  /**
   * Updates the transactions sync cursor
   */
  async updateItemCursor(
    pgUserId: string,
    itemId: string,
    cursor: string,
  ): Promise<void> {
    await this.sqlClient`
      UPDATE plaid_items
      SET transactions_cursor = ${cursor},
          updated_at = NOW()
      WHERE id = ${itemId}::uuid
        AND user_id = ${pgUserId}::uuid
    `;
  }

  /**
   * Deletes a Plaid item (cascades to accounts and transactions)
   */
  async deleteItem(pgUserId: string, itemId: string): Promise<boolean> {
    const result = await this.sqlClient`
      DELETE FROM plaid_items
      WHERE id = ${itemId}::uuid
        AND user_id = ${pgUserId}::uuid
      RETURNING id
    `;

    return result.length > 0;
  }

  /**
   * Deletes a single Plaid account by its Plaid-side account_id, scoped to a
   * known internal item id. Cascades to plaid_synced_transactions and
   * plaid_recurring_streams; the linked budget account's plaid_account_id is
   * set to NULL via ON DELETE SET NULL.
   *
   * Used by the ITEM:USER_ACCOUNT_REVOKED webhook path, where the user has
   * revoked access to a specific account via their financial institution's
   * portal. Per https://plaid.com/docs/api/items/, the integrating app
   * should delete data associated with the revoked account.
   *
   * Returns the budget_account_id that was unlinked (if any) so callers can
   * surface a notification or audit log.
   */
  async deleteAccountByPlaidAccountId(
    pgUserId: string,
    internalItemId: string,
    plaidAccountId: string,
  ): Promise<{ deleted: boolean; budgetAccountId: string | null }> {
    const rows = await this.sqlClient<
      Array<{ budget_account_id: string | null }>
    >`
      DELETE FROM plaid_accounts pa
      USING plaid_items pi
      WHERE pa.plaid_item_id = pi.id
        AND pi.id = ${internalItemId}::uuid
        AND pi.user_id = ${pgUserId}::uuid
        AND pa.account_id = ${plaidAccountId}
      RETURNING pa.budget_account_id
    `;

    if (rows.length === 0) {
      return { deleted: false, budgetAccountId: null };
    }
    return { deleted: true, budgetAccountId: rows[0].budget_account_id };
  }

  /**
   * Batch-delete locally-stored Plaid accounts by Plaid account_id with the
   * same ownership constraints as the single-delete variant. Used by the
   * verify-update reconciliation path so the entire local mutation set
   * (deletes + inserts + status flip + notification cleanup) can run in a
   * single transaction. Returns the deleted account_ids and any
   * budget_account_id forward links so callers can audit-log them.
   */
  async deleteAccountsByPlaidAccountIds(
    pgUserId: string,
    internalItemId: string,
    plaidAccountIds: string[],
  ): Promise<
    Array<{ plaidAccountId: string; budgetAccountId: string | null }>
  > {
    if (plaidAccountIds.length === 0) {
      return [];
    }
    const rows = await this.sqlClient<
      Array<{ account_id: string; budget_account_id: string | null }>
    >`
      DELETE FROM plaid_accounts pa
      USING plaid_items pi
      WHERE pa.plaid_item_id = pi.id
        AND pi.id = ${internalItemId}::uuid
        AND pi.user_id = ${pgUserId}::uuid
        AND pa.account_id = ANY(${plaidAccountIds})
      RETURNING pa.account_id, pa.budget_account_id
    `;
    return rows.map((row) => ({
      plaidAccountId: row.account_id,
      budgetAccountId: row.budget_account_id,
    }));
  }

  // ============================================
  // Plaid Accounts
  // ============================================

  /**
   * Creates Plaid accounts for an item with ownership verification.
   * Only inserts accounts if the plaid_item belongs to the user.
   *
   * Type/subtype guardrail
   * ----------------------
   * Plaid documents account_id, type, and subtype as stable for the life of
   * an account. If a later upsert sends different type/subtype values for an
   * existing row, that's a Plaid behavior shift we want to know about, not
   * a silent overwrite that could mis-classify a checking account as
   * something else mid-life.
   *
   * The ON CONFLICT path therefore preserves the existing type/subtype.
   * Before the upsert, we look up the existing rows for the incoming
   * account_ids and emit a structured warn log for any drift, including
   * the prior and incoming values so monitoring can surface it. Display
   * fields (name, official_name, mask) are still refreshed because banks
   * legitimately rename accounts.
   */
  async createAccounts(
    pgUserId: string,
    plaidItemId: string,
    accounts: Array<{
      accountId: string;
      name: string;
      officialName: string | null;
      type: string;
      subtype: string | null;
      mask: string | null;
    }>,
  ): Promise<PlaidAccountRow[]> {
    if (accounts.length === 0) {
      return [];
    }

    const accountIds = accounts.map((a) => a.accountId);

    // Pre-check: detect drift in type/subtype against existing rows.
    // Cheap indexed lookup; for first-time-connect flows the result set
    // is empty and the comparison loop is a no-op.
    const existingRows = await this.sqlClient<
      Array<{ account_id: string; type: string; subtype: string | null }>
    >`
      SELECT account_id, type, subtype
      FROM plaid_accounts
      WHERE plaid_item_id = ${plaidItemId}::uuid
        AND account_id = ANY(${accountIds}::text[])
    `;
    const existingByAccountId = new Map(
      existingRows.map((row) => [row.account_id, row]),
    );
    for (const incoming of accounts) {
      const existing = existingByAccountId.get(incoming.accountId);
      if (!existing) continue;
      if (
        existing.type !== incoming.type ||
        existing.subtype !== incoming.subtype
      ) {
        console.warn(
          '[PlaidRepository] Plaid sent different type/subtype for an existing account; preserving prior values',
          {
            plaidItemId,
            plaidAccountId: incoming.accountId,
            previous: { type: existing.type, subtype: existing.subtype },
            incoming: { type: incoming.type, subtype: incoming.subtype },
          },
        );
      }
    }

    // Batch upsert with ownership verification via INSERT...SELECT + unnest.
    // The ON CONFLICT path makes update-mode account reconciliation safe when
    // duplicate Link success / retry requests try to insert the same newly
    // authorized Plaid account concurrently. Existing budget_account_id,
    // balance cache, type, and subtype fields are intentionally preserved.
    const names = accounts.map((a) => a.name);
    const officialNames = accounts.map((a) => a.officialName);
    const types = accounts.map((a) => a.type);
    const subtypes = accounts.map((a) => a.subtype);
    const masks = accounts.map((a) => a.mask);

    const results = await this.sqlClient<PlaidAccountRow[]>`
      INSERT INTO plaid_accounts (plaid_item_id, account_id, name, official_name, type, subtype, mask)
      SELECT ${plaidItemId}::uuid, a.account_id, a.name, a.official_name, a.type, a.subtype, a.mask
      FROM unnest(
        ${accountIds}::text[],
        ${names}::text[],
        ${officialNames}::text[],
        ${types}::text[],
        ${subtypes}::text[],
        ${masks}::text[]
      ) AS a(account_id, name, official_name, type, subtype, mask)
      WHERE EXISTS (
        SELECT 1 FROM plaid_items
        WHERE id = ${plaidItemId}::uuid
          AND user_id = ${pgUserId}::uuid
      )
      ON CONFLICT ON CONSTRAINT unique_plaid_account
      DO UPDATE SET
        name = EXCLUDED.name,
        official_name = EXCLUDED.official_name,
        -- type and subtype intentionally preserved on conflict. See guardrail
        -- comment above; drift is logged before this statement runs.
        mask = EXCLUDED.mask,
        updated_at = NOW()
      RETURNING *
    `;

    const written = [...results];
    await this.recordAccountMonths(
      pgUserId,
      written.map((row) => row.id),
    );
    return written;
  }

  /**
   * Connected Plaid accounts for this user, across every Item. The product
   * cap and Plaid's per-account monthly bill both use this count.
   */
  async countAccountsByUserId(pgUserId: string): Promise<number> {
    const [row] = await this.sqlClient<Array<{ n: number }>>`
      SELECT COUNT(*)::int AS n
      FROM plaid_accounts pa
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pi.user_id = ${pgUserId}::uuid
    `;
    return row?.n ?? 0;
  }

  /**
   * Plaid bills $0.10 per /accounts/balance/get call. Count them per
   * user-month so unit economics can price the Balance product.
   */
  async incrementBalanceCalls(
    pgUserId: string,
    calls: number = 1,
  ): Promise<void> {
    // row-security-ignore: counter is keyed by the same pgUserId as the
    // Item whose Balance call just succeeded.
    await this.sqlClient`
      SELECT fn_increment_plaid_balance_calls(
        ${pgUserId}::uuid,
        ${calls}::integer
      )
    `;
  }

  async recordAccountMonths(
    pgUserId: string,
    accountIds: string[],
  ): Promise<void> {
    if (accountIds.length === 0) return;
    // row-security-ignore: occupancy rows are keyed by the same pgUserId
    // as the accounts just written; ON CONFLICT DO NOTHING is idempotent.
    await this.sqlClient`
      SELECT fn_record_plaid_account_months(
        ${pgUserId}::uuid,
        ${accountIds}::uuid[]
      )
    `;
  }

  /**
   * The budget accounts of one budget that are backed by a Plaid account.
   *
   * RLS: the caller must own the Plaid item AND hold accepted access to the
   * budget, so a shared member reads only what the budget itself exposes.
   * Used by the budget-analysis refresh to decide which stored transactions
   * and streams belong to the budget being analysed.
   */
  async getBudgetAccountLinks(
    pgUserId: string,
    budgetId: string,
  ): Promise<PlaidBudgetAccountLink[]> {
    return this.sqlClient<PlaidBudgetAccountLink[]>`
      SELECT pa.id AS plaid_account_id, a.id AS budget_account_id, a.name AS account_name
      FROM plaid_accounts pa
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      INNER JOIN accounts a ON a.plaid_account_id = pa.id
      WHERE pi.user_id = ${pgUserId}::uuid
        AND a.budget_id = ${budgetId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = a.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
        )
    `;
  }

  /**
   * Gets accounts for an item with ownership verification
   */
  async getAccountsByItemId(
    pgUserId: string,
    itemId: string,
  ): Promise<PlaidAccountRow[]> {
    const accounts = await this.sqlClient<PlaidAccountRow[]>`
      SELECT pa.*
      FROM plaid_accounts pa
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pi.id = ${itemId}::uuid
        AND pi.user_id = ${pgUserId}::uuid
      ORDER BY pa.created_at
    `;

    return accounts;
  }

  /**
   * Gets accounts by IDs with ownership verification
   */
  async getAccountsByIds(
    pgUserId: string,
    accountIds: string[],
  ): Promise<PlaidAccountRow[]> {
    if (accountIds.length === 0) {
      return [];
    }

    const accounts = await this.sqlClient<PlaidAccountRow[]>`
      SELECT pa.*
      FROM plaid_accounts pa
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pa.id = ANY(${accountIds}::uuid[])
        AND pi.user_id = ${pgUserId}::uuid
    `;

    return accounts;
  }

  /**
   * Gets a single account by ID with ownership verification
   */
  async getAccountById(
    pgUserId: string,
    accountId: string,
  ): Promise<PlaidAccountRow | null> {
    const [account] = await this.sqlClient<PlaidAccountRow[]>`
      SELECT pa.*
      FROM plaid_accounts pa
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pa.id = ${accountId}::uuid
        AND pi.user_id = ${pgUserId}::uuid
    `;

    return account || null;
  }

  /**
   * Updates account balance and last_fetched_at
   */
  async updateAccountBalance(
    pgUserId: string,
    accountId: string,
    balance: number,
    fetchedAt: Date,
  ): Promise<void> {
    await this.sqlClient`
      UPDATE plaid_accounts pa
      SET last_fetched_balance = ${balance},
          last_fetched_at = ${fetchedAt},
          updated_at = NOW()
      FROM plaid_items pi
      WHERE pa.id = ${accountId}::uuid
        AND pa.plaid_item_id = pi.id
        AND pi.user_id = ${pgUserId}::uuid
    `;
  }

  /**
   * Bulk update account balances
   */
  async updateAccountBalances(
    pgUserId: string,
    updates: Array<{ accountId: string; balance: number }>,
  ): Promise<void> {
    if (updates.length === 0) {
      return;
    }

    const ids = updates.map((u) => u.accountId);
    const balances = updates.map((u) => u.balance);

    await this.sqlClient`
      UPDATE plaid_accounts pa
      SET last_fetched_balance = u.balance,
          last_fetched_at = NOW(),
          updated_at = NOW()
      FROM unnest(${ids}::uuid[], ${balances}::numeric[]) AS u(id, balance)
      INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
      WHERE pa.id = u.id
        AND pi.user_id = ${pgUserId}::uuid
    `;
  }

  /**
   * Links a Plaid account to a budget account.
   * Atomically checks that the budget has only one owner (Plaid data sharing restriction Rule 3).
   *
   * @returns true if link succeeded, false if blocked by multi-owner restriction
   */
  async linkToBudgetAccount(
    pgUserId: string,
    plaidAccountId: string,
    budgetAccountId: string,
  ): Promise<boolean> {
    // Atomic update with multi-owner check embedded in WHERE clause
    // This prevents TOCTOU race conditions where another owner could be added
    // between the check and the update
    const result = await this.sqlClient`
      UPDATE plaid_accounts pa
      SET budget_account_id = ${budgetAccountId}::uuid,
          updated_at = NOW()
      FROM plaid_items pi
      WHERE pa.id = ${plaidAccountId}::uuid
        AND pa.plaid_item_id = pi.id
        AND pi.user_id = ${pgUserId}::uuid
        AND (
          -- Allow if budget account doesn't exist (will fail FK constraint) or has single owner
          NOT EXISTS (
            SELECT 1 FROM accounts a WHERE a.id = ${budgetAccountId}::uuid
          )
          OR (
            SELECT COUNT(*) FROM budget_access ba
            WHERE ba.budget_id = (SELECT budget_id FROM accounts WHERE id = ${budgetAccountId}::uuid)
              AND ba.permission = 'owner'
          ) <= 1
        )
      RETURNING pa.id
    `;

    return result.length > 0;
  }

  /**
   * Unlinks a Plaid account from a budget account
   */
  async unlinkFromBudgetAccount(
    pgUserId: string,
    plaidAccountId: string,
  ): Promise<void> {
    await this.sqlClient`
      UPDATE plaid_accounts pa
      SET budget_account_id = NULL,
          updated_at = NOW()
      FROM plaid_items pi
      WHERE pa.id = ${plaidAccountId}::uuid
        AND pa.plaid_item_id = pi.id
        AND pi.user_id = ${pgUserId}::uuid
    `;
  }

  // ============================================
  // Plaid Institution Metadata Cache (shared across users)
  // ============================================

  /**
   * Looks up cached institution metadata by Plaid institution_id.
   * Returns null when there is no cached row yet (the caller is expected to
   * fetch from Plaid and call upsertInstitution).
   *
   * No user_id check: this is global metadata shared by every user that
   * connects through the same institution.
   */
  async getInstitutionById(
    institutionId: string,
  ): Promise<PlaidInstitutionRow | null> {
    const [row] = await this.sqlClient<PlaidInstitutionRow[]>`
      SELECT institution_id, name, logo, primary_color, url, fetched_at, updated_at
      FROM plaid_institutions
      WHERE institution_id = ${institutionId}
    `;
    return row || null;
  }

  /**
   * Looks up cached institution metadata for a list of institution_ids in one
   * round-trip. Returns a Map keyed by institution_id. IDs missing from the
   * cache are simply absent from the map.
   */
  async getInstitutionsByIds(
    institutionIds: string[],
  ): Promise<Map<string, PlaidInstitutionRow>> {
    if (institutionIds.length === 0) return new Map();

    const rows = await this.sqlClient<PlaidInstitutionRow[]>`
      SELECT institution_id, name, logo, primary_color, url, fetched_at, updated_at
      FROM plaid_institutions
      WHERE institution_id = ANY(${institutionIds}::text[])
    `;

    return new Map(rows.map((r) => [r.institution_id, r]));
  }

  /**
   * Upserts a row into the shared institution metadata cache.
   * Logo is stored as the empty string when Plaid had no logo for the
   * institution; that distinguishes "we tried, none available" from "never
   * fetched yet" (NULL in the row would only happen on a partial insert).
   */
  async upsertInstitution(metadata: {
    institutionId: string;
    name: string | null;
    logo: string | null;
    primaryColor: string | null;
    url: string | null;
  }): Promise<void> {
    await this.sqlClient`
      INSERT INTO plaid_institutions (institution_id, name, logo, primary_color, url, fetched_at, updated_at)
      VALUES (
        ${metadata.institutionId},
        ${metadata.name},
        ${metadata.logo ?? ''},
        ${metadata.primaryColor},
        ${metadata.url},
        NOW(),
        NOW()
      )
      ON CONFLICT (institution_id) DO UPDATE
        SET name = EXCLUDED.name,
            logo = EXCLUDED.logo,
            primary_color = EXCLUDED.primary_color,
            url = EXCLUDED.url,
            updated_at = NOW()
    `;
  }

  /**
   * Negative-cache marker: writes a row with NULL logo and fetched_at=NOW()
   * to record that the lazy-load fetch failed for this institution. Future
   * lookups can use the row's age to gate retries (see
   * `apps/backend/src/services/PlaidInstitutionBackfill.ts`). On conflict,
   * only `fetched_at` is bumped: a prior successful row (logo not null)
   * is never overwritten by a later transient failure.
   */
  async markInstitutionFetchFailed(institutionId: string): Promise<void> {
    await this.sqlClient`
      INSERT INTO plaid_institutions (institution_id, name, logo, primary_color, url, fetched_at, updated_at)
      VALUES (${institutionId}, NULL, NULL, NULL, NULL, NOW(), NOW())
      ON CONFLICT (institution_id) DO UPDATE
        SET fetched_at = NOW(),
            updated_at = NOW()
        WHERE plaid_institutions.logo IS NULL
    `;
  }

  // ============================================
  // Helper: Decrypt access token
  // ============================================

  /**
   * Decrypts the access token from a PlaidItemRow
   * Call this only when needed for Plaid API calls
   */
  decryptAccessToken(encryptedToken: string): string {
    return decrypt(encryptedToken);
  }
}

/**
 * Factory function to create a new PlaidRepository instance
 */
export function createPlaidRepository(
  transactionClient?: postgres.TransactionSql,
): PlaidRepository {
  return new PlaidRepository(transactionClient);
}
