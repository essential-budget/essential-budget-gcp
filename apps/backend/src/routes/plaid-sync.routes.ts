/**
 * Plaid Transaction Sync Routes
 *
 * Provides endpoints for syncing transactions and fetching balances:
 * - POST /api/plaid/transactions - Fetch and sync transactions from Plaid
 * - POST /api/plaid/transactions/stored - Get stored transactions (no Plaid API call)
 * - GET /api/plaid/balances - Get real-time balances for connected accounts
 *
 * All routes require Premium subscription + plaid beta feature.
 */
import { Hono } from 'hono';
import { jsonValidator } from '../utils/validation-helpers';
import { HTTPException } from 'hono/http-exception';
import {
  FetchTransactionsRequestSchema,
  GetStoredTransactionsRequestSchema,
} from '@my-eb-app/shared/schemas';
import {
  PlaidService,
  PlaidRateLimitError,
  PlaidInstitutionDownError,
  PlaidItemLoginRequiredError,
} from '../services/PlaidService';
import {
  createPlaidRepository,
  type PlaidAccountRow,
} from '../repositories/plaid.repository';
import { createPlaidSyncRepository } from '../repositories/plaid-sync.repository';
import { transaction } from '../db/config';
import {
  TransactionNormalizer,
  type NormalizedTransactionWithAccount,
} from '../services/TransactionNormalizer';
import {
  getPlaidRateLimiter,
  PlaidRateLimitExceededError,
} from '../services/PlaidRateLimiter';
import {
  getPlaidBalanceCache,
  type CachedBalance,
} from '../services/PlaidBalanceCache';
import { requirePremium } from '../middleware/auth';
import type { AuthenticatedUser } from '../middleware/auth';
import {
  publishPlaidEvent,
  createPlaidTransactionsFetchedEvent,
} from '../services/PlaidEventPublisher';

type PremiumVariables = {
  user: AuthenticatedUser;
  pgUserId: string;
};

const app = new Hono<{ Variables: PremiumVariables }>();

// ============================================
// POST /api/plaid/transactions/stored
// ============================================
// Returns all stored transactions from the database for given account IDs (no Plaid API call).
// Used by budget creation to get previously synced transactions.
// Premium: REQUIRED
app.post(
  '/transactions/stored',
  requirePremium,
  jsonValidator(GetStoredTransactionsRequestSchema),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const { accountIds, limit } = c.req.valid('json');

    try {
      const plaidRepo = createPlaidRepository();
      const plaidSyncRepo = createPlaidSyncRepository();

      // 1. Verify ownership
      const accounts = await plaidRepo.getAccountsByIds(pgUserId, accountIds);
      if (accounts.length !== accountIds.length) {
        throw new HTTPException(403, {
          message: 'Access denied to one or more accounts',
        });
      }

      // 2. Fetch all stored transactions
      const rows = await plaidSyncRepo.getSyncedTransactionsByAccountIds(
        pgUserId,
        accountIds,
        limit,
      );

      // 3. Build account summaries
      const countByAccount = new Map<string, number>();
      for (const row of rows) {
        countByAccount.set(
          row.plaid_account_id,
          (countByAccount.get(row.plaid_account_id) || 0) + 1,
        );
      }

      const accountSummaries = accounts.map((a) => ({
        accountId: a.id,
        accountName: a.name,
        transactionCount: countByAccount.get(a.id) || 0,
      }));

      // 5. Map to response format (includes plaidAccountId for grouping)
      // Convert amount from minor units (cents) back to dollars for display/AI consumption
      const transactions = rows.map((row) => ({
        plaidTransactionId: row.plaid_transaction_id,
        date:
          row.date instanceof Date
            ? row.date.toISOString().split('T')[0]
            : String(row.date),
        description: row.description,
        amount: row.amount / 100,
        hash: row.hash,
        plaidAccountId: row.plaid_account_id,
      }));

      return c.json({
        accounts: accountSummaries,
        transactions,
        total: transactions.length,
      });
    } catch (error) {
      if (error instanceof HTTPException) throw error;
      console.error('[Plaid] Failed to fetch stored transactions:', error);
      throw new HTTPException(500, {
        message: 'Failed to fetch stored transactions',
      });
    }
  },
);

// ============================================
// POST /api/plaid/transactions
// ============================================
// Fetches transactions from Plaid for selected accounts
// Uses cursor-based sync for incremental updates
// Premium: REQUIRED
app.post(
  '/transactions',
  requirePremium,
  jsonValidator(FetchTransactionsRequestSchema),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const user = c.get('user');
    const { accountIds } = c.req.valid('json');

    try {
      const plaidRepo = createPlaidRepository();
      const plaidSyncRepo = createPlaidSyncRepository();

      // PlaidService is constructed lazily on first use so a request that hits
      // the requires_update / disabled status gate below never has to read the
      // PLAID_* env vars (and never has to construct the SDK client). Keeps the
      // gate fail-fast and avoids coupling the gate's behaviour to env state.
      const rateLimiter = getPlaidRateLimiter();
      let plaidService: PlaidService | null = null;
      const getPlaidService = (): PlaidService => {
        if (!plaidService) plaidService = new PlaidService(rateLimiter);
        return plaidService;
      };

      // 1. Verify user owns these accounts and get their items
      const accounts = await plaidRepo.getAccountsByIds(pgUserId, accountIds);

      if (accounts.length !== accountIds.length) {
        throw new HTTPException(403, {
          message: 'Access denied to one or more accounts',
        });
      }

      // 2. Group accounts by item (to minimize Plaid API calls)
      const accountsByItem = groupAccountsByItem(accounts);

      // 3. Fetch and normalize transactions for each item
      const cursorUpdates: Array<{ itemId: string; cursor: string }> = [];
      const allTransactions: NormalizedTransactionWithAccount[] = [];
      const accountSummaries: Array<{
        accountId: string;
        accountName: string;
        totalTransactions: number;
        newTransactions: number;
        alreadyMatched: number;
      }> = [];

      for (const [itemId, itemAccounts] of accountsByItem) {
        // Get item to access cursor and encrypted token
        const item = await plaidRepo.getItemById(pgUserId, itemId);
        if (!item) continue;

        // Check if item is in a state that blocks pulls. Both requires_update
        // (bank wants the user to log in again) and disabled (user revoked
        // permission at the bank) need the user's attention before any Plaid
        // call can succeed, so surface them with the same friendly 409 the UI
        // handles. Whether the recovery path that follows is update mode or a
        // fresh re-link is decided in /refresh-link-token, which inspects the
        // actual Plaid error code (see utils/plaid-update-mode-recovery.ts).
        if (item.status === 'requires_update' || item.status === 'disabled') {
          throw new HTTPException(409, {
            message: 'Bank connection requires re-authentication',
            cause: {
              code: 'ITEM_LOGIN_REQUIRED',
              itemId: item.id,
              institutionName: item.institution_name,
            },
          });
        }

        // Get decrypted access token
        const accessToken = await plaidRepo.getAccessToken(pgUserId, itemId);
        if (!accessToken) continue;

        try {
          // Sync transactions (handles pagination internally)
          const syncResult = await getPlaidService().syncTransactions(
            accessToken,
            item.transactions_cursor,
            90, // days_requested for initial sync
          );

          // Track cursor update - will be applied LAST after all DB operations succeed
          cursorUpdates.push({
            itemId: item.id,
            cursor: syncResult.nextCursor,
          });

          // Create a map from Plaid account_id to our database account
          const plaidAccountIdToDbAccount = new Map<string, PlaidAccountRow>();
          for (const account of itemAccounts) {
            plaidAccountIdToDbAccount.set(account.account_id, account);
          }

          // Filter to only requested accounts
          const requestedPlaidAccountIds = new Set(
            itemAccounts.map((a) => a.account_id),
          );

          // Process added transactions
          const relevantAdded = syncResult.added.filter((tx) =>
            requestedPlaidAccountIds.has(tx.accountId),
          );

          // Normalize and track account for each transaction
          for (const tx of relevantAdded) {
            if (tx.pending) continue; // Skip pending transactions

            const dbAccount = plaidAccountIdToDbAccount.get(tx.accountId);
            if (!dbAccount) continue;

            const normalized =
              await TransactionNormalizer.normalizePlaidTransaction(
                {
                  transaction_id: tx.transactionId,
                  account_id: tx.accountId,
                  date: tx.date,
                  name: tx.name,
                  merchant_name: tx.merchantName,
                  amount: tx.amount,
                  iso_currency_code: tx.isoCurrencyCode,
                  pending: tx.pending,
                },
                tx.isoCurrencyCode || 'USD',
              );

            allTransactions.push({
              ...normalized,
              plaidAccountId: dbAccount.id,
            });
          }

          // Handle modified transactions
          if (syncResult.modified.length > 0) {
            const modifiedToUpdate: Array<{
              plaidAccountId: string;
              plaidTransactionId: string;
              date: string;
              description: string;
              amount: number;
              hash: string;
            }> = [];

            for (const tx of syncResult.modified) {
              if (tx.pending) continue;
              if (!requestedPlaidAccountIds.has(tx.accountId)) continue;

              const dbAccount = plaidAccountIdToDbAccount.get(tx.accountId);
              if (!dbAccount) continue;

              const normalized =
                await TransactionNormalizer.normalizePlaidTransaction(
                  {
                    transaction_id: tx.transactionId,
                    account_id: tx.accountId,
                    date: tx.date,
                    name: tx.name,
                    merchant_name: tx.merchantName,
                    amount: tx.amount,
                    iso_currency_code: tx.isoCurrencyCode,
                    pending: tx.pending,
                  },
                  tx.isoCurrencyCode || 'USD',
                );

              modifiedToUpdate.push({
                plaidAccountId: dbAccount.id,
                plaidTransactionId: normalized.plaidTransactionId,
                date: normalized.date,
                description: normalized.description,
                amount: normalized.amount,
                hash: normalized.hash,
              });
            }

            if (modifiedToUpdate.length > 0) {
              await plaidSyncRepo.updateSyncedTransactions(
                pgUserId,
                modifiedToUpdate,
              );
            }
          }

          // Handle removed transactions
          if (syncResult.removed.length > 0) {
            await plaidSyncRepo.removeSyncedTransactions(
              pgUserId,
              syncResult.removed.map((r) => r.transactionId),
            );
          }

          // Track per-account transaction counts for summaries
          for (const account of itemAccounts) {
            const accountTxCount = allTransactions.filter(
              (tx) => tx.plaidAccountId === account.id,
            ).length;

            accountSummaries.push({
              accountId: account.id,
              accountName: account.name,
              totalTransactions: accountTxCount,
              newTransactions: 0, // Will be updated after dedup
              alreadyMatched: 0, // Will be updated after dedup
            });
          }
        } catch (error) {
          if (error instanceof PlaidItemLoginRequiredError) {
            // Update item status
            await plaidRepo.updateItemStatus(
              pgUserId,
              item.id,
              'requires_update',
            );

            throw new HTTPException(409, {
              message: 'Bank connection requires re-authentication',
              cause: {
                code: 'ITEM_LOGIN_REQUIRED',
                itemId: item.id,
                institutionName: item.institution_name,
              },
            });
          }
          throw error;
        }
      }

      // 4. Deduplicate via plaid_transaction_id
      const existingIds = await plaidSyncRepo.getExistingTransactionIds(
        pgUserId,
        accountIds,
      );

      const newTransactions = allTransactions.filter(
        (tx) => !existingIds.has(tx.plaidTransactionId),
      );

      const duplicateCount = allTransactions.length - newTransactions.length;

      // 5-6. Store transactions and update cursors atomically
      // Cursor updates are LAST inside the transaction so a crash before commit
      // leaves cursors unchanged and re-sync retries from the same position.
      await transaction(async (txClient) => {
        const txPlaidRepo = createPlaidRepository(txClient);
        const txPlaidSyncRepo = createPlaidSyncRepository(txClient);

        if (newTransactions.length > 0) {
          await txPlaidSyncRepo.storeSyncedTransactions(
            pgUserId,
            newTransactions.map((tx) => ({
              plaidAccountId: tx.plaidAccountId,
              plaidTransactionId: tx.plaidTransactionId,
              date: tx.date,
              description: tx.description,
              amount: tx.amount,
              hash: tx.hash,
            })),
          );
        }

        for (const { itemId, cursor } of cursorUpdates) {
          await txPlaidRepo.updateItemCursor(pgUserId, itemId, cursor);
        }
      });

      // Publish one SSE event per synced item so other devices learn about
      // the newly stored transactions (non-critical)
      try {
        for (const { itemId } of cursorUpdates) {
          const itemAccountIds = (accountsByItem.get(itemId) ?? []).map(
            (a) => a.id,
          );
          const itemAccountIdSet = new Set(itemAccountIds);
          const newTransactionCount = newTransactions.filter((tx) =>
            itemAccountIdSet.has(tx.plaidAccountId),
          ).length;
          const event = createPlaidTransactionsFetchedEvent(
            user.uid,
            itemId,
            itemAccountIds,
            newTransactionCount,
          );
          await publishPlaidEvent(event);
        }
      } catch (sseError) {
        console.warn('[Plaid] Failed to publish SSE event:', sseError);
      }

      // 7. Update summaries with dedup info
      const updatedSummaries = accountSummaries.map((summary) => {
        const newForAccount = newTransactions.filter(
          (tx) => tx.plaidAccountId === summary.accountId,
        ).length;

        return {
          ...summary,
          newTransactions: newForAccount,
          alreadyMatched: summary.totalTransactions - newForAccount,
        };
      });

      // 8. Return response (without plaidAccountId in transaction output)
      return c.json({
        accounts: updatedSummaries,
        transactions: newTransactions.map((tx) => ({
          plaidTransactionId: tx.plaidTransactionId,
          date: tx.date,
          description: tx.description,
          amount: tx.amount,
          hash: tx.hash,
        })),
        summary: {
          totalFetched: allTransactions.length,
          newCount: newTransactions.length,
          duplicateCount,
        },
      });
    } catch (error) {
      if (error instanceof HTTPException) {
        throw error;
      }

      console.error('[Plaid] Failed to fetch transactions:', error);

      if (error instanceof PlaidRateLimitError) {
        throw new HTTPException(429, {
          message: 'Too many requests. Please try again in a few minutes.',
        });
      }

      if (error instanceof PlaidInstitutionDownError) {
        throw new HTTPException(503, {
          message:
            'Your bank is temporarily unavailable. Please try again later.',
        });
      }

      throw new HTTPException(500, {
        message: 'Failed to fetch transactions',
      });
    }
  },
);

// ============================================
// GET /api/plaid/balances
// ============================================
// Fetches real-time balances for all connected Plaid accounts
// Uses Redis cache (1 hour TTL) to reduce Plaid API calls
// Premium: REQUIRED
app.get('/balances', requirePremium, async (c) => {
  const pgUserId = c.get('pgUserId')!;

  try {
    const rateLimiter = getPlaidRateLimiter();
    const plaidService = new PlaidService(rateLimiter);
    const plaidRepo = createPlaidRepository();
    const balanceCache = getPlaidBalanceCache();

    // 1. Get all user's items and accounts
    const items = await plaidRepo.getItemsByUserId(pgUserId);

    if (items.length === 0) {
      return c.json({ balances: [] });
    }

    const allAccounts: Array<{
      itemId: string;
      account: PlaidAccountRow;
    }> = [];

    for (const item of items) {
      const accounts = await plaidRepo.getAccountsByItemId(pgUserId, item.id);
      for (const account of accounts) {
        allAccounts.push({ itemId: item.id, account });
      }
    }

    // 2. Check cache for existing balances
    const accountIds = allAccounts.map((a) => a.account.id);
    const cachedBalances = await balanceCache.getBalances(accountIds);

    // 3. Identify accounts that need fresh data
    const accountsToFetch = allAccounts.filter(
      (a) => !cachedBalances.has(a.account.id),
    );

    // 4. Fetch fresh balances for non-cached accounts
    const freshBalances = new Map<string, CachedBalance>();

    // Group by item to minimize API calls
    const toFetchByItem = new Map<string, typeof allAccounts>();
    for (const acc of accountsToFetch) {
      if (!toFetchByItem.has(acc.itemId)) {
        toFetchByItem.set(acc.itemId, []);
      }
      toFetchByItem.get(acc.itemId)!.push(acc);
    }

    for (const [itemId, itemAccounts] of toFetchByItem) {
      const item = items.find((i) => i.id === itemId);
      if (!item || item.status !== 'active') continue;

      try {
        const accessToken = await plaidRepo.getAccessToken(pgUserId, itemId);
        if (!accessToken) continue;
        const plaidBalances = await plaidService.getBalances(accessToken);

        for (const plaidBalance of plaidBalances) {
          const account = itemAccounts.find(
            (a) => a.account.account_id === plaidBalance.accountId,
          );
          if (!account) continue;

          // Convert to minor units
          const decimals = getDecimalPlaces(plaidBalance.isoCurrencyCode);
          const factor = Math.pow(10, decimals);

          const cached: CachedBalance = {
            current: Math.round(plaidBalance.current * factor),
            available:
              plaidBalance.available != null
                ? Math.round(plaidBalance.available * factor)
                : null,
            limit:
              plaidBalance.limit != null
                ? Math.round(plaidBalance.limit * factor)
                : null,
            cachedAt: new Date().toISOString(),
          };

          freshBalances.set(account.account.id, cached);

          // Update database
          await plaidRepo.updateAccountBalance(
            pgUserId,
            account.account.id,
            cached.current,
            new Date(),
          );
        }
      } catch (error) {
        if (error instanceof PlaidItemLoginRequiredError) {
          await plaidRepo.updateItemStatus(pgUserId, itemId, 'requires_update');
        } else {
          console.error(
            `[Plaid] Failed to fetch balances for item ${itemId}:`,
            error,
          );
        }
      }
    }

    // 5. Cache fresh balances
    if (freshBalances.size > 0) {
      await balanceCache.setBalances(freshBalances);
    }

    // 6. Combine cached and fresh balances
    const allBalances = new Map<string, CachedBalance>([
      ...cachedBalances,
      ...freshBalances,
    ]);

    // 7. Build response
    const response = allAccounts.map(({ account }) => {
      const balance = allBalances.get(account.id);

      return {
        accountId: account.id,
        budgetAccountId: account.budget_account_id,
        current: balance?.current ?? account.last_fetched_balance ?? 0,
        available: balance?.available ?? null,
        limit: balance?.limit ?? null,
        lastUpdated:
          balance?.cachedAt ?? account.last_fetched_at?.toISOString() ?? null,
      };
    });

    return c.json({ balances: response });
  } catch (error) {
    console.error('[Plaid] Failed to get balances:', error);

    if (error instanceof PlaidRateLimitExceededError) {
      throw new HTTPException(429, {
        message: 'Too many requests. Please try again later.',
      });
    }

    throw new HTTPException(500, {
      message: 'Failed to fetch account balances',
    });
  }
});

// ============================================
// Helper Functions
// ============================================

/**
 * Gets decimal places for currency (for converting to minor units)
 */
function getDecimalPlaces(isoCurrencyCode: string | null): number {
  const zeroDecimalCurrencies = ['JPY', 'KRW', 'VND', 'CLP'];
  if (isoCurrencyCode && zeroDecimalCurrencies.includes(isoCurrencyCode)) {
    return 0;
  }
  return 2;
}

/**
 * Groups Plaid accounts by their parent item ID
 */
function groupAccountsByItem(
  accounts: PlaidAccountRow[],
): Map<string, PlaidAccountRow[]> {
  const grouped = new Map<string, PlaidAccountRow[]>();

  for (const account of accounts) {
    const itemId = account.plaid_item_id;
    if (!grouped.has(itemId)) {
      grouped.set(itemId, []);
    }
    grouped.get(itemId)!.push(account);
  }

  return grouped;
}

export default app;
