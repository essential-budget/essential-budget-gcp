/**
 * Plaid Account Management Routes
 *
 * Provides endpoints for account linking, management, and recurring streams:
 * - PUT /api/plaid/accounts/:accountId/link - Link Plaid account to budget account
 * - DELETE /api/plaid/accounts/:accountId/link - Unlink Plaid account from budget account
 * - POST /api/plaid/refresh-link-token - Create link token for re-authentication
 * - POST /api/plaid/verify-update - Verify re-authentication success
 * - GET /api/plaid/recurring - Get cached recurring streams
 * - POST /api/plaid/recurring/refresh - Force refresh recurring streams
 * - DELETE /api/plaid/items/:itemId - Disconnect a Plaid item
 *
 * Mix of premium and auth-only routes. Re-auth and disconnect routes do NOT
 * require Premium (users must be able to fix/remove connections regardless).
 */
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import {
  LinkBudgetAccountRequestSchema,
  RefreshLinkTokenRequestSchema,
} from '@my-eb-app/shared/schemas';
import { jsonValidator } from '../utils/validation-helpers';
import { isValidUuid, takeReplacementThenCap } from '@my-eb-app/shared';
import {
  PlaidService,
  PlaidApiError,
  PlaidRateLimitError,
  PlaidItemLoginRequiredError,
} from '../services/PlaidService';
import { createPlaidRepository } from '../repositories/plaid.repository';
import {
  createPlaidSyncRepository,
  type PlaidRecurringStreamRow,
} from '../repositories/plaid-sync.repository';
import { transaction } from '../db/config';
import { createNotificationRepository } from '../repositories/notification.repository';
import { getPlaidRateLimiter } from '../services/PlaidRateLimiter';
import { requirePremium, requireAuth } from '../middleware/auth';
import type { AuthenticatedUser } from '../middleware/auth';
import {
  publishPlaidEvent,
  createPlaidItemUpdatedEvent,
  createPlaidItemDeletedEvent,
} from '../services/PlaidEventPublisher';
import { isUpdateModeUnrecoverable } from '../utils/plaid-update-mode-recovery';
import type { DecodedIdToken } from 'firebase-admin/auth';

type PremiumVariables = {
  user: AuthenticatedUser;
  pgUserId: string;
};

type AuthVariables = {
  user: DecodedIdToken;
  pgUserId: string;
};

const app = new Hono<{ Variables: PremiumVariables | AuthVariables }>();

// ============================================
// PUT /api/plaid/accounts/:accountId/link
// ============================================
// Links a Plaid account to a budget account
// Premium: REQUIRED
app.put(
  '/accounts/:accountId/link',
  requirePremium,
  jsonValidator(LinkBudgetAccountRequestSchema),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const user = c.get('user');
    const plaidAccountId = c.req.param('accountId');
    const { budgetAccountId } = c.req.valid('json');

    // Validate UUID format
    if (!isValidUuid(plaidAccountId)) {
      throw new HTTPException(400, {
        message: 'Invalid account ID format',
      });
    }

    try {
      // Wrap both link operations in a transaction for atomicity
      const linkedItemId = await transaction(async (txClient) => {
        const plaidRepo = createPlaidRepository(txClient);

        // Verify ownership of Plaid account
        const account = await plaidRepo.getAccountById(
          pgUserId,
          plaidAccountId,
        );
        if (!account) {
          throw new HTTPException(404, {
            message: 'Plaid account not found',
          });
        }

        // Link the account atomically with multi-owner check (Rule 3)
        const linked = await plaidRepo.linkToBudgetAccount(
          pgUserId,
          plaidAccountId,
          budgetAccountId,
        );

        if (!linked) {
          throw new HTTPException(400, {
            message:
              'Cannot connect Plaid to multi-owner budgets. Budgets with multiple owners cannot have bank connections to ensure clear data ownership. Remove additional owners first.',
          });
        }

        // Set forward link on budget account (atomic RLS: verify user is owner)
        const [updatedAccount] = await txClient<Array<{ id: string }>>`
        UPDATE accounts a SET plaid_account_id = ${plaidAccountId}::uuid
        WHERE a.id = ${budgetAccountId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = a.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.permission = 'owner'
              AND ba.accepted_at IS NOT NULL
          )
        RETURNING a.id
      `;

        if (!updatedAccount) {
          throw new HTTPException(403, {
            message: 'You must be the budget owner to link bank accounts',
          });
        }

        // Compliance: the budget can now hold bank-imported data, so stamp
        // the one-way plaid_data_present flag exactly as creation-with-bank
        // does. Without this, a budget linked after creation could bypass
        // the make-public block and the single-owner rule.
        const [budgetRow] = await txClient<Array<{ budget_id: string }>>`
          SELECT a.budget_id FROM accounts a
          WHERE a.id = ${budgetAccountId}::uuid
        `;
        if (budgetRow) {
          await txClient`
            UPDATE budgets SET plaid_data_present = TRUE
            WHERE id = ${budgetRow.budget_id}::uuid
          `;
        }

        return account.plaid_item_id;
      });

      // Publish SSE event so other devices refresh link state (non-critical)
      try {
        const item = await createPlaidRepository().getItemById(
          pgUserId,
          linkedItemId,
        );
        if (item) {
          const event = createPlaidItemUpdatedEvent(
            user.uid,
            item.id,
            item.status,
          );
          await publishPlaidEvent(event);
        }
      } catch (sseError) {
        console.warn('[Plaid] Failed to publish SSE event:', sseError);
      }

      return c.json({ success: true });
    } catch (error) {
      if (error instanceof HTTPException) {
        throw error;
      }

      console.error('[Plaid] Failed to link account:', error);
      throw new HTTPException(500, {
        message: 'Failed to link account',
      });
    }
  },
);

// ============================================
// DELETE /api/plaid/accounts/:accountId/link
// ============================================
// Unlinks a Plaid account from its budget account
// Premium: REQUIRED
app.delete('/accounts/:accountId/link', requirePremium, async (c) => {
  const pgUserId = c.get('pgUserId')!;
  const user = c.get('user');
  const plaidAccountId = c.req.param('accountId');

  // Validate UUID format
  if (!isValidUuid(plaidAccountId)) {
    throw new HTTPException(400, {
      message: 'Invalid account ID format',
    });
  }

  try {
    // Wrap both unlink operations in a transaction for atomicity
    const unlinkedItemId = await transaction(async (txClient) => {
      const plaidRepo = createPlaidRepository(txClient);

      // Verify ownership of Plaid account
      const account = await plaidRepo.getAccountById(pgUserId, plaidAccountId);
      if (!account) {
        throw new HTTPException(404, {
          message: 'Plaid account not found',
        });
      }

      // Clear forward link on budget account (atomic RLS: verify user is owner)
      if (account.budget_account_id) {
        const [updated] = await txClient<Array<{ id: string }>>`
          UPDATE accounts a SET plaid_account_id = NULL
          WHERE a.id = ${account.budget_account_id}::uuid
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = a.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.permission = 'owner'
                AND ba.accepted_at IS NOT NULL
            )
          RETURNING a.id
        `;

        if (!updated) {
          throw new HTTPException(403, {
            message: 'You must be the budget owner to unlink bank accounts',
          });
        }
      }

      // Unlink the account (clears plaid_accounts.budget_account_id)
      await plaidRepo.unlinkFromBudgetAccount(pgUserId, plaidAccountId);

      return account.plaid_item_id;
    });

    // Publish SSE event so other devices refresh link state (non-critical)
    try {
      const item = await createPlaidRepository().getItemById(
        pgUserId,
        unlinkedItemId,
      );
      if (item) {
        const event = createPlaidItemUpdatedEvent(
          user.uid,
          item.id,
          item.status,
        );
        await publishPlaidEvent(event);
      }
    } catch (sseError) {
      console.warn('[Plaid] Failed to publish SSE event:', sseError);
    }

    return c.json({ success: true });
  } catch (error) {
    if (error instanceof HTTPException) {
      throw error;
    }

    console.error('[Plaid] Failed to unlink account:', error);
    throw new HTTPException(500, {
      message: 'Failed to unlink account',
    });
  }
});

// ============================================
// RE-AUTHENTICATION ROUTES
// These routes do NOT require Premium subscription
// Users must be able to fix broken connections regardless of subscription status
// ============================================

// ============================================
// POST /api/plaid/refresh-link-token
// ============================================
// Creates a link token for re-authenticating an existing item
// Premium: NOT REQUIRED (users must be able to fix connections)
app.post(
  '/refresh-link-token',
  requireAuth,
  jsonValidator(RefreshLinkTokenRequestSchema),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const { itemId } = c.req.valid('json');

    try {
      const rateLimiter = getPlaidRateLimiter();
      const plaidService = new PlaidService(rateLimiter);
      const plaidRepo = createPlaidRepository();

      // Get item with ownership check
      const item = await plaidRepo.getItemById(pgUserId, itemId);

      if (!item) {
        throw new HTTPException(404, {
          message: 'Bank connection not found',
        });
      }

      // Get decrypted access token
      const accessToken = await plaidRepo.getAccessToken(pgUserId, itemId);
      if (!accessToken) {
        throw new HTTPException(404, {
          message: 'Bank connection not found',
        });
      }

      // Create update-mode link token
      const { linkToken, expiration } =
        await plaidService.createUpdateLinkToken(accessToken);

      return c.json({
        linkToken,
        expiration,
      });
    } catch (error) {
      console.error('[Plaid] Failed to create refresh link token:', error);

      if (error instanceof HTTPException) {
        throw error;
      }

      if (error instanceof PlaidApiError) {
        if (isUpdateModeUnrecoverable(error.code)) {
          throw new HTTPException(422, {
            message: 'This bank cannot be reconnected automatically',
            cause: {
              code: 'NEEDS_FRESH_LINK',
              plaidCode: error.code,
              itemId,
            },
          });
        }

        throw new HTTPException(500, {
          message: 'Failed to initialize re-authentication',
        });
      }

      throw new HTTPException(500, {
        message: 'Failed to initialize re-authentication',
      });
    }
  },
);

// ============================================
// POST /api/plaid/verify-update
// ============================================
// Called after successful Plaid Link update to verify and restore status
// Premium: NOT REQUIRED (users must be able to fix connections)
app.post(
  '/verify-update',
  requireAuth,
  jsonValidator(z.object({ itemId: z.string().uuid() })),
  async (c) => {
    const pgUserId = c.get('pgUserId')!;
    const user = c.get('user');
    const { itemId } = c.req.valid('json');

    try {
      const rateLimiter = getPlaidRateLimiter();
      const plaidService = new PlaidService(rateLimiter);
      const plaidRepo = createPlaidRepository();

      // Get item with ownership check
      const item = await plaidRepo.getItemById(pgUserId, itemId);

      if (!item) {
        throw new HTTPException(404, {
          message: 'Bank connection not found',
        });
      }

      // Get decrypted access token and test it
      const accessToken = await plaidRepo.getAccessToken(pgUserId, itemId);
      if (!accessToken) {
        throw new HTTPException(404, {
          message: 'Bank connection not found',
        });
      }

      try {
        // Fetch accounts both to verify the token works AND to reconcile our
        // local plaid_accounts set with what Plaid currently authorises. Per
        // https://plaid.com/docs/link/update-mode/, users can change which
        // accounts are shared during the update-mode flow (Plaid's Account
        // Select), AND for many US OAuth institutions Account Select is
        // enabled in update mode regardless of `update.account_selection_enabled`.
        // The reconciliation has to handle three deltas:
        //
        //   1. Local rows whose account_id is no longer in Plaid's authorised
        //      set: deleted (cascade drops synced transactions and recurring
        //      streams; budget-account forward link nulled). This is the
        //      revocation half.
        //   2. Plaid response accounts whose account_id is not present locally:
        //      inserted as new plaid_accounts rows so they show up in Linked
        //      Accounts and become available for budget linking. This handles
        //      Account Select adding a previously un-authorised account, or a
        //      re-grant where Plaid issues a fresh account_id.
        //   3. Plaid response accounts that violate the app's supported-type
        //      contract (anything other than depository checking/savings) are
        //      filtered out before insert. account_filters on the update-mode
        //      link token does the same enforcement on Plaid's side, but per
        //      the Plaid docs OAuth institutions may not honour the filter,
        //      so this is a backstop.
        //
        // Existing accounts with changed metadata (name/mask) are left alone
        // for now; that change set is rare and would require an UPDATE path
        // we do not yet need.
        //
        // The Plaid API call stays outside the local transaction. Once we
        // have the authoritative response we open a single transaction so
        // the deletes, inserts, item-status flip, and notification cleanup
        // either all commit or all roll back (KEEP 3 in the user-docs-refactor
        // review). Pre-fix, a mid-request failure could leave accounts
        // partially reconciled with the item flipped to active anyway.
        const plaidAccounts = await plaidService.getAccounts(accessToken);
        const authorizedPlaidAccountIds = new Set(
          plaidAccounts.map((a) => a.accountId),
        );

        const localAccounts = await plaidRepo.getAccountsByItemId(
          pgUserId,
          itemId,
        );
        const localPlaidAccountIds = new Set(
          localAccounts.map((a) => a.account_id),
        );

        // Delta 1: collect locally-stored accounts that are no longer authorised.
        const accountsToDelete = localAccounts
          .filter((local) => !authorizedPlaidAccountIds.has(local.account_id))
          .map((local) => local.account_id);

        // Delta 2 + 3: collect Plaid-authorised accounts not yet in our DB.
        // Split the unrecognised-by-us set out separately so we can both
        // tell the mobile client about the filtered accounts (so the user
        // is not silently shown a smaller list than they selected) and log
        // the offending subtypes for product visibility.
        const candidateNewAccounts = plaidAccounts.filter(
          (a) => !localPlaidAccountIds.has(a.accountId),
        );
        const isSupportedSubtype = (a: {
          type: string;
          subtype: string | null;
        }) =>
          a.type === 'depository' &&
          (a.subtype === 'checking' || a.subtype === 'savings');
        const newPlaidAccounts =
          candidateNewAccounts.filter(isSupportedSubtype);
        const unsupportedNewAccounts = candidateNewAccounts.filter(
          (a) => !isSupportedSubtype(a),
        );

        const totalConnected = await plaidRepo.countAccountsByUserId(pgUserId);
        const remainingAfterDelete = Math.max(
          0,
          totalConnected - accountsToDelete.length,
        );
        const { toInsert: accountsToInsert, skippedOverCap } =
          takeReplacementThenCap(
            remainingAfterDelete,
            accountsToDelete.length,
            newPlaidAccounts,
          );
        if (skippedOverCap.length > 0) {
          console.log(
            `[Plaid] verify-update skipped ${skippedOverCap.length} account(s) over the connected-account cap for item ${itemId}`,
          );
        }

        if (unsupportedNewAccounts.length > 0) {
          console.log(
            `[Plaid] verify-update filtered ${unsupportedNewAccounts.length} unsupported-subtype account(s) for item ${itemId}`,
            {
              itemId,
              unsupported: unsupportedNewAccounts.map((a) => ({
                plaidAccountId: a.accountId,
                type: a.type,
                subtype: a.subtype,
              })),
            },
          );
        }

        // Atomic local mutation set: deletes, inserts, status flip, and
        // notification cleanup all share one transaction. Transaction-scoped
        // repositories ensure each call sees the others' changes.
        const { removedAccounts, addedAccountCount } = await transaction(
          async (tx) => {
            const txPlaidRepo = createPlaidRepository(tx);
            const txNotificationRepo = createNotificationRepository({
              transactionClient: tx,
            });

            const removed = await txPlaidRepo.deleteAccountsByPlaidAccountIds(
              pgUserId,
              itemId,
              accountsToDelete,
            );

            let added = 0;
            if (accountsToInsert.length > 0) {
              const inserted = await txPlaidRepo.createAccounts(
                pgUserId,
                itemId,
                accountsToInsert.map((a) => ({
                  accountId: a.accountId,
                  name: a.name,
                  officialName: a.officialName,
                  type: a.type,
                  subtype: a.subtype,
                  mask: a.mask,
                })),
              );
              added = inserted.length;
            }

            await txPlaidRepo.updateItemStatus(pgUserId, itemId, 'active');
            await txNotificationRepo.markPlaidNotificationsActioned(
              pgUserId,
              itemId,
            );

            return { removedAccounts: removed, addedAccountCount: added };
          },
        );

        // Publish SSE event for real-time sync (non-critical)
        try {
          const firebaseUid = user.uid;
          const event = createPlaidItemUpdatedEvent(
            firebaseUid,
            itemId,
            'active',
          );
          await publishPlaidEvent(event);
        } catch (sseError) {
          console.warn('[Plaid] Failed to publish SSE event:', sseError);
        }

        if (removedAccounts.length > 0 || addedAccountCount > 0) {
          console.log(
            `[Plaid] verify-update reconciled item ${itemId}: removed ${removedAccounts.length} de-authorised account(s), added ${addedAccountCount} newly authorised account(s)`,
            { removedAccounts, addedAccountCount },
          );
        }

        return c.json({
          success: true,
          status: 'active',
          removedAccountCount: removedAccounts.length,
          addedAccountCount,
          // KEEP 10: surface unsupported-subtype filtering so the mobile
          // client can tell the user why their selected count and the
          // newly-linked count don't match. The supported subtypes are
          // depository:checking / depository:savings (see filter above);
          // anything else is reported here.
          unsupportedAccountCount: unsupportedNewAccounts.length,
          unsupportedAccounts: unsupportedNewAccounts.map((a) => ({
            plaidAccountId: a.accountId,
            name: a.name,
            subtype: a.subtype,
          })),
          overCapAccountCount: skippedOverCap.length,
        });
      } catch (plaidError) {
        // Token still not working
        if (plaidError instanceof PlaidItemLoginRequiredError) {
          return c.json({
            success: false,
            status: 'requires_update',
            message: 'Re-authentication required',
          });
        }
        throw plaidError;
      }
    } catch (error) {
      console.error('[Plaid] Failed to verify update:', error);

      if (error instanceof HTTPException) {
        throw error;
      }

      throw new HTTPException(500, {
        message: 'Failed to verify bank connection',
      });
    }
  },
);

// ============================================
// GET /api/plaid/recurring
// ============================================
// Gets cached recurring outflow streams (subscriptions/bills) from database
// Premium: REQUIRED
app.get('/recurring', requirePremium, async (c) => {
  const pgUserId = c.get('pgUserId')!;

  try {
    const plaidSyncRepo = createPlaidSyncRepository();
    const { streams, oldestFetchedAt } =
      await plaidSyncRepo.getRecurringStreamsByUserId(pgUserId);

    const now = new Date();
    const staleThreshold = 24 * 60 * 60 * 1000;
    const hasStaleData = oldestFetchedAt
      ? now.getTime() - oldestFetchedAt.getTime() > staleThreshold
      : streams.length === 0;

    const subscriptions = streams.map((stream: PlaidRecurringStreamRow) => ({
      id: stream.id,
      plaidAccountId: stream.plaid_account_id,
      streamId: stream.stream_id,
      streamType: stream.stream_type,
      merchantName: stream.merchant_name,
      description: stream.description,
      frequency: stream.frequency,
      averageAmount: stream.average_amount,
      lastAmount: stream.last_amount,
      firstDate: stream.first_date.toISOString().split('T')[0],
      lastDate: stream.last_date.toISOString().split('T')[0],
      predictedNextDate: stream.predicted_next_date
        ? stream.predicted_next_date.toISOString().split('T')[0]
        : null,
      isActive: stream.is_active,
      status: stream.status,
      categoryPrimary: stream.category_primary,
      categoryDetailed: stream.category_detailed,
      isoCurrencyCode: stream.iso_currency_code,
    }));

    return c.json({
      subscriptions,
      lastUpdated: oldestFetchedAt?.toISOString() ?? null,
      hasStaleData,
    });
  } catch (error) {
    console.error('[Plaid] Failed to get subscriptions:', error);
    throw new HTTPException(500, {
      message: 'Failed to retrieve subscriptions',
    });
  }
});

// ============================================
// POST /api/plaid/recurring/refresh
// ============================================
// Force refresh recurring streams from Plaid API
// Premium: REQUIRED
app.post('/recurring/refresh', requirePremium, async (c) => {
  const pgUserId = c.get('pgUserId')!;

  try {
    const rateLimiter = getPlaidRateLimiter();
    const plaidService = new PlaidService(rateLimiter);
    const plaidRepo = createPlaidRepository();
    const plaidSyncRepo = createPlaidSyncRepository();

    const items = await plaidRepo.getItemsByUserId(pgUserId);
    if (items.length === 0) {
      return c.json({
        subscriptions: [],
        lastUpdated: null,
        hasStaleData: false,
      });
    }

    for (const item of items) {
      if (item.status !== 'active') continue;

      try {
        const accessToken = await plaidRepo.getAccessToken(pgUserId, item.id);
        if (!accessToken) continue;

        const { inflowStreams, outflowStreams } =
          await plaidService.getRecurringTransactions(accessToken);

        const accounts = await plaidRepo.getAccountsByItemId(pgUserId, item.id);
        const plaidAccountIdToDbId = new Map<string, string>();
        for (const account of accounts) {
          plaidAccountIdToDbId.set(account.account_id, account.id);
        }

        const allStreams = [
          ...inflowStreams.map((s) => ({
            ...s,
            streamType: 'inflow' as const,
          })),
          ...outflowStreams.map((s) => ({
            ...s,
            streamType: 'outflow' as const,
          })),
        ];

        const streamsByAccount = new Map<string, typeof allStreams>();
        for (const stream of allStreams) {
          const dbAccountId = plaidAccountIdToDbId.get(stream.accountId);
          if (!dbAccountId) continue;
          if (!streamsByAccount.has(dbAccountId))
            streamsByAccount.set(dbAccountId, []);
          streamsByAccount.get(dbAccountId)!.push(stream);
        }

        for (const [dbAccountId, accountStreams] of streamsByAccount) {
          await plaidSyncRepo.upsertRecurringStreams(
            pgUserId,
            dbAccountId,
            accountStreams.map((s) => ({
              streamId: s.streamId,
              streamType: s.streamType,
              merchantName: s.merchantName,
              description: s.description,
              frequency: s.frequency,
              averageAmount: s.averageAmountCents,
              lastAmount: s.lastAmountCents,
              firstDate: s.firstDate,
              lastDate: s.lastDate,
              predictedNextDate: s.predictedNextDate,
              isActive: s.isActive,
              status: s.status,
              categoryPrimary: s.categoryPrimary,
              categoryDetailed: s.categoryDetailed,
              isoCurrencyCode: s.isoCurrencyCode,
              transactionIds: s.transactionIds,
            })),
          );
          await plaidSyncRepo.deleteOrphanedStreams(
            pgUserId,
            dbAccountId,
            accountStreams.map((s) => s.streamId),
          );
        }

        for (const account of accounts) {
          if (!streamsByAccount.has(account.id)) {
            await plaidSyncRepo.deleteOrphanedStreams(pgUserId, account.id, []);
          }
        }
      } catch (itemError) {
        console.error(
          `[Plaid] Failed to refresh streams for item ${item.id}:`,
          itemError,
        );
        if (itemError instanceof PlaidItemLoginRequiredError) {
          await plaidRepo.updateItemStatus(
            pgUserId,
            item.id,
            'requires_update',
          );
        }
      }
    }

    const { streams, oldestFetchedAt } =
      await plaidSyncRepo.getRecurringStreamsByUserId(pgUserId);
    const subscriptions = streams.map((stream: PlaidRecurringStreamRow) => ({
      id: stream.id,
      plaidAccountId: stream.plaid_account_id,
      streamId: stream.stream_id,
      streamType: stream.stream_type,
      merchantName: stream.merchant_name,
      description: stream.description,
      frequency: stream.frequency,
      averageAmount: stream.average_amount,
      lastAmount: stream.last_amount,
      firstDate: stream.first_date.toISOString().split('T')[0],
      lastDate: stream.last_date.toISOString().split('T')[0],
      predictedNextDate: stream.predicted_next_date
        ? stream.predicted_next_date.toISOString().split('T')[0]
        : null,
      isActive: stream.is_active,
      status: stream.status,
      categoryPrimary: stream.category_primary,
      categoryDetailed: stream.category_detailed,
      isoCurrencyCode: stream.iso_currency_code,
    }));

    return c.json({
      subscriptions,
      lastUpdated: oldestFetchedAt?.toISOString() ?? new Date().toISOString(),
      hasStaleData: false,
    });
  } catch (error) {
    console.error('[Plaid] Failed to refresh subscriptions:', error);
    if (error instanceof PlaidRateLimitError) {
      throw new HTTPException(429, {
        message: 'Too many requests. Please try again in a few minutes.',
      });
    }
    throw new HTTPException(500, {
      message: 'Failed to refresh subscriptions',
    });
  }
});

// ============================================
// DELETE /api/plaid/items/:itemId
// ============================================
// Disconnects a Plaid item (removes access token from Plaid and our database)
// Premium: NOT REQUIRED, Beta: NOT REQUIRED (users can always disconnect)
app.delete('/items/:itemId', requireAuth, async (c) => {
  const pgUserId = c.get('pgUserId')!;
  const user = c.get('user');
  const itemId = c.req.param('itemId');

  // Validate UUID format
  if (!isValidUuid(itemId)) {
    throw new HTTPException(400, {
      message: 'Invalid item ID format',
    });
  }

  try {
    const rateLimiter = getPlaidRateLimiter();
    const plaidService = new PlaidService(rateLimiter);
    const plaidRepo = createPlaidRepository();

    // Get item with ownership check
    const item = await plaidRepo.getItemById(pgUserId, itemId);

    if (!item) {
      throw new HTTPException(404, {
        message: 'Bank connection not found',
      });
    }

    // Try to remove from Plaid (best effort). Two distinct failure modes:
    //   1. We can't decrypt our stored access token (corrupted/test data).
    //      No Plaid call is made; the Plaid item state is unchanged.
    //   2. The decrypted token is rejected by Plaid (network error, item
    //      already removed upstream, etc.). The Plaid call ran but did
    //      not confirm removal -- the only case with billing implications.
    //
    // Both paths are logged distinctly so triage doesn't have to guess.
    // Either way we proceed with local deletion: a failed remove leaves
    // an orphaned Plaid item, but blocking the user's disconnect because
    // we can't decrypt OUR side is worse UX than that orphan.
    let accessToken: string | null = null;
    try {
      accessToken = await plaidRepo.getAccessToken(pgUserId, itemId);
    } catch (decryptError) {
      console.warn(
        '[Plaid] Failed to decrypt access token for disconnect; skipping /item/remove',
        {
          itemId,
          error:
            decryptError instanceof Error
              ? decryptError.message
              : String(decryptError),
        },
      );
    }

    if (accessToken) {
      try {
        await plaidService.removeItem(accessToken);
      } catch (removeError) {
        console.warn(
          '[Plaid] /item/remove failed during disconnect; proceeding with local deletion',
          {
            itemId,
            error:
              removeError instanceof Error
                ? removeError.message
                : String(removeError),
          },
        );
      }
    }

    // Delete from database (cascades to plaid_accounts and plaid_synced_transactions)
    const deleted = await plaidRepo.deleteItem(pgUserId, itemId);

    if (!deleted) {
      throw new HTTPException(404, {
        message: 'Bank connection not found',
      });
    }

    // Publish SSE event for real-time sync (non-critical)
    try {
      const firebaseUid = user.uid;
      const event = createPlaidItemDeletedEvent(firebaseUid, itemId);
      await publishPlaidEvent(event);
    } catch (sseError) {
      console.warn('[Plaid] Failed to publish SSE event:', sseError);
    }

    return c.json({ success: true });
  } catch (error) {
    console.error('[Plaid] Failed to delete item:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    throw new HTTPException(500, {
      message: 'Failed to disconnect bank',
    });
  }
});

export default app;
