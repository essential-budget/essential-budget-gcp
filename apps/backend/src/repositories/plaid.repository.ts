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
    institutionName: string | null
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
  async getItemById(pgUserId: string, itemId: string): Promise<PlaidItemRow | null> {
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
  async getItemByPlaidItemId(pgUserId: string, plaidItemId: string): Promise<PlaidItemRow | null> {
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
    const [item] = await this.sqlClient<Array<{
      id: string;
      user_id: string;
      plaid_item_id: string;
      institution_name: string | null;
      status: string;
    }>>`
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
  async getAccessToken(pgUserId: string, itemId: string): Promise<string | null> {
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
    status: 'active' | 'requires_update' | 'disabled'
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
    cursor: string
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

  // ============================================
  // Plaid Accounts
  // ============================================

  /**
   * Creates Plaid accounts for an item with ownership verification.
   * Only inserts accounts if the plaid_item belongs to the user.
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
    }>
  ): Promise<PlaidAccountRow[]> {
    if (accounts.length === 0) {
      return [];
    }

    // Batch insert with ownership verification via INSERT...SELECT + unnest
    const accountIds = accounts.map((a) => a.accountId);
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
      RETURNING *
    `;

    return [...results];
  }

  /**
   * Gets accounts for an item with ownership verification
   */
  async getAccountsByItemId(pgUserId: string, itemId: string): Promise<PlaidAccountRow[]> {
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
  async getAccountsByIds(pgUserId: string, accountIds: string[]): Promise<PlaidAccountRow[]> {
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
  async getAccountById(pgUserId: string, accountId: string): Promise<PlaidAccountRow | null> {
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
    fetchedAt: Date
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
    updates: Array<{ accountId: string; balance: number }>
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
    budgetAccountId: string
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
    plaidAccountId: string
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
  transactionClient?: postgres.TransactionSql
): PlaidRepository {
  return new PlaidRepository(transactionClient);
}
